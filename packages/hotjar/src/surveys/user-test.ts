import { later } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { focusableIn } from "@ownside/widget/focus";
import { renderContent } from "@ownside/widget/rich-text";
import { safeLink } from "@ownside/widget/urls";

import { describeReply, nextIndex } from "./answers.js";
import type { Reply } from "./answers.js";
import { widgetClass } from "./context.js";
import type { SurveyContext } from "./context.js";
import { createSurveyHost, createToggle } from "./frame.js";
import { readPoll } from "./model.js";
import type { Question } from "./model.js";
import { button, questionStep } from "./steps.js";
import { createTestReports, loadTask } from "./test-reports.js";
import type { TestTask } from "./test-reports.js";
import {
  clearProgress,
  isHotjarOrigin,
  readProgress,
  testState,
  writeProgress,
} from "./test-state.js";

/** Hotjar only has these texts in English. */
const texts = {
  done: "Done",
  hints: [
    "Press “Done” when you have finished the task",
    "Press “Skip” if you cannot finish it",
    "Fold this window away to see the whole page",
  ],
  loading: "One moment…",
  preview: "This is a preview. Hotjar does not save the answers.",
  skip: "Skip",
  start: "Begin",
  thanks: "The test is complete. Thank you!",
  welcome: "Before you begin",
};
/** The buttons of a task ignore the click that opened the task. */
const guardTime = 500;

/** Replies to the message that a task is done. */
const readNext = (data: Fields | string | null) => {
  const next = fieldsOf(fieldsOf(data).ut_next);
  const { task_uuid: taskId, url } = fieldsOf(next.params);
  const { action } = next;
  return action === "finished" || action === "continue" || action === "redirect"
    ? { action, taskId, url: String(url ?? "") }
    : undefined;
};
const announceEnd = (taskId: string) => {
  const opener: Window | null =
    window.opener ?? (window.parent === window ? null : window.parent.opener);
  // The page of Hotjar that led here waits for the message, and no other page may read it.
  const origin = testState.sender();
  if (origin) {
    opener?.postMessage({ ut_done: true, ut_task_uuid: taskId }, origin);
  }
};

const heading = (text: string) => {
  const node = element("h2", { id: "question" });
  node.append(renderContent({ type: "text", value: text }));
  return node;
};

const showTask = (
  signal: AbortSignal,
  context: SurveyContext,
  { count, position, survey, taskId }: TestTask,
  restart: () => void
) => {
  const { minimized } = context;
  const poll = readPoll(survey, "popover");
  const { questions } = poll;
  const labels = context.labels(poll.language);
  const reports = createTestReports(context, taskId);
  const progress = readProgress();
  const rendered = Date.now();
  let engaged: number | undefined;
  let isMinimized = minimized.has(poll.id);
  let isWelcome =
    progress.index === 0 &&
    questions.length > 0 &&
    testState.values.seenWelcome !== true;
  /** Hotjar only learns how long the questions of this page load took. */
  const times = new Map<string, number>();

  const [first] = questions;
  if (progress.seen.length === 0 && first) {
    progress.seen = [first.uuid];
  }
  // Like Hotjar, do not time a step that began before the page was loaded again.
  let stepRendered = progress.seen.length > 1 ? undefined : rendered;
  const host = createSurveyHost(poll, document.body);
  host.element.classList.add(widgetClass, `_hj-widget-theme-${poll.skin}`);
  signal.addEventListener("abort", host.dispose, { once: true });
  const content = element("div", { class: "content" });
  const toggle = createToggle(poll, labels);
  const frame = element(
    "section",
    { "aria-labelledby": "question", class: "survey popover surface enter" },
    toggle.element,
    content
  );
  frame.dataset.side = poll.position.includes("left") ? "left" : "right";
  host.root.append(frame);
  const refresh = () => {
    toggle.update(isMinimized, questions[progress.index]?.text ?? "");
    frame.classList.toggle("minimized", isMinimized);
    content.inert = isMinimized;
  };
  toggle.element.addEventListener("click", () => {
    isMinimized = !isMinimized;
    if (isMinimized) {
      minimized.add(poll.id);
    } else {
      minimized.remove(poll.id);
    }
    refresh();
  });

  const interact = () => {
    engaged ??= Date.now();
  };
  const save = () => {
    const last = progress.given.at(-1)?.questionUuid;
    const taken = stepRendered && Date.now() - stepRendered;
    if (last && taken) {
      times.set(String(last), taken);
    }
    void reports.save(
      progress.given.map((answer) => {
        const time = times.get(String(answer.questionUuid));
        return time ? { ...answer, msSinceStepWasRendered: time } : answer;
      }),
      progress.seen
    );
  };
  const finish = () => {
    const now = Date.now();
    void reports.finish({
      ...(engaged !== undefined && {
        completion_time_from_engagement_ms: now - engaged,
      }),
      completion_time_from_render_ms: now - rendered,
    });
  };

  const follow = async ({
    action,
    taskId: nextTask,
    url,
  }: NonNullable<ReturnType<typeof readNext>>) => {
    if (action === "finished") {
      await reports.event("ut_finished");
    }
    await reports.settled();
    later(signal, 0, () => {
      if (action === "finished") {
        testState.clear();
        return;
      }
      clearProgress();
      testState.update({ task_uuid: nextTask });
      if (action === "continue") {
        restart();
      } else {
        const address = safeLink(url);
        if (address) {
          location.assign(address);
        }
      }
    });
  };
  const showEnd = () => {
    toggle.element.hidden = true;
    const thanks = element("p", { id: "question", role: "status" });
    thanks.textContent = texts.loading;
    content.replaceChildren(thanks);
    const received = new AbortController();
    window.addEventListener(
      "message",
      ({ data, origin }: MessageEvent<Fields | string | null>) => {
        const next = isHotjarOrigin(origin) ? readNext(data) : undefined;
        if (!next) {
          return;
        }
        received.abort();
        if (next.action === "finished") {
          thanks.textContent = texts.thanks;
          content.append(
            element(
              "div",
              { class: "actions" },
              button(labels.close, "primary", () => {
                host.dispose();
                window.opener?.focus();
                window.close();
              })
            )
          );
        }
        void follow(next);
      },
      { signal: AbortSignal.any([signal, received.signal]) }
    );
    testState.update({ seenWelcome: false });
    announceEnd(taskId);
  };

  const advance = (
    question: Question,
    reply: Reply | undefined,
    isSkipped: boolean,
    render: () => void
  ) => {
    interact();
    progress.index = nextIndex(questions, progress.index, reply, isSkipped);
    const next = questions[progress.index];
    if (next) {
      progress.seen = [...progress.seen, next.uuid];
    }
    if (reply) {
      progress.drafts.set(question.uuid, reply);
      if (!isSkipped) {
        progress.given = [...progress.given, ...describeReply(question, reply)];
        save();
      }
    }
    writeProgress(progress);
    stepRendered = Date.now();
    render();
  };
  const welcomeStep = (render: () => void) => [
    heading(texts.welcome),
    element("ul", {}, ...texts.hints.map((hint) => element("li", {}, hint))),
    element(
      "div",
      { class: "actions" },
      button(texts.start, "primary", () => {
        isWelcome = false;
        testState.update({ seenWelcome: true });
        void reports.event("ut_started");
        render();
      })
    ),
  ];
  /** The first question describes the task. Its two answers are "yes" and "no". */
  const taskStep = (question: Question, render: () => void) => {
    const conclude = (isDone: boolean) => {
      const text = isDone ? "yes" : "no";
      const choice = question.choices.find((item) => item.text === text);
      void reports.event(isDone ? "ut_task_done" : "ut_task_given_up");
      advance(question, { index: choice?.index ?? null, text }, false, render);
    };
    const actions = [
      button(texts.skip, "secondary", () => conclude(false)),
      button(texts.done, "primary", () => conclude(true)),
    ];
    for (const action of actions) {
      action.disabled = true;
    }
    later(signal, guardTime, () => {
      for (const action of actions) {
        action.disabled = false;
      }
    });
    void reports.event("ut_task_started");
    const details = element("p", { class: "details" });
    details.append(
      renderContent({ type: "text", value: question.description })
    );
    return [
      element("p", { class: "details" }, `${position + 1} / ${count}`),
      heading(question.text),
      details,
      element("div", { class: "actions" }, ...actions),
    ];
  };
  const followUpStep = (question: Question, render: () => void) =>
    questionStep(
      question,
      { context, labels, poll },
      {
        advance: (reply, isSkipped) =>
          advance(question, reply, isSkipped, render),
        draft: progress.drafts.get(question.uuid),
        interact,
        onChange(reply) {
          progress.drafts.set(question.uuid, reply);
          writeProgress(progress);
        },
      }
    ).filter((node) => node !== undefined);
  const render = () => {
    const question = questions[progress.index];
    if (!question) {
      finish();
      showEnd();
    } else if (isWelcome) {
      content.replaceChildren(...welcomeStep(render));
    } else {
      const step = progress.index === 0 ? taskStep : followUpStep;
      content.replaceChildren(...step(question, render));
    }
    if (reports.isPreview) {
      content.append(element("p", { class: "warning" }, texts.preview));
    }
    refresh();
    if (engaged !== undefined) {
      focusableIn(content)[0]?.focus();
    }
  };
  writeProgress(progress);
  render();
};

/** Lead a participant of a Hotjar user test through the tasks on this site. */
export const createUserTest = (context: SurveyContext) => {
  let current: AbortController | undefined;
  const run = async () => {
    const lifetime = new AbortController();
    const signal = AbortSignal.any([context.signal, lifetime.signal]);
    const previous = current;
    current = lifetime;
    const task = await loadTask(signal, context);
    if (task && !signal.aborted) {
      previous?.abort();
      showTask(signal, context, task, () => {
        void run();
      });
    }
  };
  return {
    run() {
      void run();
    },
  };
};
