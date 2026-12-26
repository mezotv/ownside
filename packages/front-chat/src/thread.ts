import { element } from "@ownside/widget/dom";

import { choose } from "./bot.js";
import { attachmentNode, bodyOf, formNode, referenceNodes } from "./content.js";
import { labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { loadOlder, loadThread } from "./conversation.js";
import { createForm } from "./custom-form.js";
import type { HelpTarget } from "./help-target.js";
import { articleTarget } from "./help-target.js";
import { icon, iconButton, textButton } from "./icons.js";
import type { FrontChatLabels } from "./labels.js";
import type { Attachment, Message } from "./messages.js";
import { inputOf, typeOf } from "./nodes.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";
import { currentProgress, refreshed, senderName } from "./state.js";
import { groupMessages, timelineOf } from "./timeline.js";
import { messageTime } from "./times.js";
import { second } from "./wire.js";

/** The author of everything that the assistant says. */
const assistantId = "assistant";
/** The tool of the assistant that searches the help center. */
const answerTool = "ai_answers";
const nearEnd = 40;
const paragraph = /\n+/u;

const deliveryOf = (
  { delivery }: Message,
  labels: FrontChatLabels,
  time: string
): string[] => {
  switch (delivery) {
    case "failed": {
      return [labels.undelivered];
    }
    case "sending": {
      return [labels.sending];
    }
    case "sent": {
      return [labels.sent];
    }
    case "delivered": {
      return [labels.sent, "-", time];
    }
    default: {
      return [time];
    }
  }
};

/** A generated answer has a bubble for each paragraph. */
const splitAnswer = (message: Message, question: string): Message[] => {
  const { generated, html } = message;
  if (!generated) {
    return [message];
  }
  const texts = (html ?? message.body).split(paragraph).filter(Boolean);
  const { generated: _extra, ...plain } = message;
  const parts = texts.map((text, index): Message => ({
    ...plain,
    id: `${message.id}-${index}`,
    ...(html === undefined ? { body: text } : { html: text }),
    ...(index === texts.length - 1 && { generated }),
  }));
  return generated.asks
    ? [
        ...parts,
        { ...plain, body: question, html: "", id: `${message.id}-asks` },
      ]
    : parts;
};

const positionOf = (index: number, count: number) => {
  if (count === 1) {
    return "alone";
  }
  if (index === 0) {
    return "first";
  }
  return index === count - 1 ? "last" : "middle";
};

interface Look {
  avatars: boolean;
  fresh: boolean;
  last: boolean;
}
/** A picture says which answers a model wrote. */
const sparkleOf = (label: string, fresh: boolean) =>
  element(
    "span",
    { class: "fc-ai", "data-tip": label },
    fresh ? icon("star", 12) : icon("sparkles", 20)
  );
const pictureOf = ({ author }: Message) =>
  element(
    "span",
    { class: "fc-avatar" },
    author.avatar ? element("img", { alt: "", src: author.avatar }) : null
  );
const statusOf = (
  group: readonly Message[],
  latest: Message,
  last: boolean,
  labels: FrontChatLabels,
  time: string
) => {
  if (group.some(({ delivery }) => delivery === "failed")) {
    return deliveryOf({ ...latest, delivery: "failed" }, labels, time);
  }
  return !latest.inbound && last ? deliveryOf(latest, labels, time) : [time];
};
const drawGroup = (
  context: Context,
  group: readonly Message[],
  { avatars, fresh, last }: Look,
  fileOf: (id: string, file: Attachment) => HTMLElement
) => {
  const labels = labelsOf(context);
  const locale = context.state.settings?.locale ?? "en";
  const [first] = group;
  const latest = group.at(-1);
  if (!first || !latest) {
    return element("div");
  }
  const author = first.bot
    ? first.author.name
    : senderName(context.state, first.author.name);
  const generated = group.some(
    (message) => message.generated && message.author.id !== assistantId
  );
  const parts = group.flatMap((message) =>
    splitAnswer(message, labels.answered)
  );
  const time = messageTime(latest.time, locale, labels.now);
  const failed = group.some(({ delivery }) => delivery === "failed");
  const status = statusOf(group, latest, last, labels, time);
  const bubbles = parts.map((message, index) => {
    const position = positionOf(index, parts.length);
    const [file] = message.attachments;
    const content = message.form ? formNode(message) : bodyOf(message);
    const node = file
      ? element("div", { class: "fc-attached" }, fileOf(message.id, file))
      : element(
          "div",
          { class: `fc-bubble fc-${position}` },
          element("div", { class: "fc-text" }, content),
          ...referenceNodes(context, message.generated?.references ?? [])
        );
    return node;
  });
  const picture =
    first.inbound && !first.bot && avatars && !fresh ? pictureOf(first) : null;
  const node = element(
    "div",
    { class: `fc-group ${first.inbound ? "fc-agent" : "fc-visitor"}` },
    first.inbound && author
      ? element(
          "span",
          { class: "fc-author" },
          author,
          generated ? sparkleOf(labels.aiDisclosure, fresh) : null
        )
      : null,
    element("div", { class: "fc-bubbles" }, picture, ...bubbles),
    element(
      "span",
      { class: failed ? "fc-time fc-failed" : "fc-time" },
      ...status.flatMap((text, index) => [
        index ? " " : null,
        document.createTextNode(text),
      ])
    )
  );
  if (fresh) {
    node.addEventListener("click", () => node.classList.toggle("fc-dated"));
  }
  return node;
};

/** What the chatbot does while the visitor waits. */
const waitingTexts = (
  context: Context
): readonly (readonly [string, number])[] => {
  const { assistant, phase } = context.state;
  const labels = labelsOf(context);
  if (phase === "assistant") {
    return assistant.tool === answerTool
      ? [
          [labels.lookingForSources, 5 * second],
          [labels.generatingResponse, 5 * second],
        ]
      : [];
  }
  if (phase === "chat" || refreshed(context.state)) {
    return [];
  }
  const search =
    typeOf(currentProgress(context.state).node) === "semantic_search";
  return [
    [labels.looking, 5 * second],
    [labels.thinking, 5 * second],
    ...(search
      ? ([
          [labels.lookingForSources, second / 2],
          [labels.generatingResponse, 5 * second],
        ] as const)
      : []),
  ];
};
const createTyping = (context: Context): Part => {
  const node = element(
    "div",
    { class: "fc-typing", role: "status" },
    element(
      "span",
      { class: "fc-dots" },
      element("i"),
      element("i"),
      element("i")
    )
  );
  const text = element("span", { class: "fc-typing-text" });
  node.append(text);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tool: string | undefined;
  const step = (
    texts: readonly (readonly [string, number])[],
    index: number
  ) => {
    const [label, time] = texts[index] ?? [];
    if (label === undefined) {
      return;
    }
    text.textContent = label;
    timer = setTimeout(() => step(texts, index + 1), time);
  };
  const draw = () => {
    const { assistant, page, typing } = context.state;
    const shown = typing && page.name === "main";
    if (shown === !node.hidden && tool === assistant.tool) {
      return;
    }
    ({ tool } = assistant);
    clearTimeout(timer);
    text.textContent = "";
    node.hidden = !shown;
    if (shown) {
      step(waitingTexts(context), 0);
    }
  };
  node.hidden = true;
  context.lifetime.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });
  return { draw, node };
};

/** Answers that the current step offers. */
const createChoices = (context: Context): Part => {
  const node = element("div", { class: "fc-choices" });
  const fill = redraws(node);
  const draw = () => {
    const { page, phase } = context.state;
    const progress = currentProgress(context.state);
    const active =
      page.name === "main" &&
      (phase === "chatbot" || phase === "engage") &&
      progress.status === "idle" &&
      progress.words === undefined &&
      progress.shown > progress.responses.length;
    const input = active ? inputOf(progress) : undefined;
    const choices = input?.kind === "choices" ? input.choices : [];
    const isSearch = typeOf(progress.node) === "semantic_search";
    const labels = labelsOf(context);
    node.hidden = !choices.length;
    fill([choices, isSearch, progress.node?.id, progress.inputs.length], () =>
      choices.map((choice, index) => {
        const answers = [labels.answeredYes, labels.answeredNo];
        return textButton(
          (isSearch ? answers[index] : undefined) ?? choice.label,
          "fc-choice",
          () => {
            void choose(context, choice);
          }
        );
      })
    );
  };
  return { draw, node };
};

/** The messages of the current or of an earlier conversation. */
export const createThread = (
  context: Context,
  openHelp: (target: HelpTarget) => void
): Part & { leave: () => void } => {
  const list = element("div", {
    "aria-live": "polite",
    class: "fc-list",
    role: "log",
  });
  const typing = createTyping(context);
  const choices = createChoices(context);
  const form = createForm(context);
  const inner = element(
    "div",
    { class: "fc-inner" },
    list,
    typing.node,
    choices.node,
    form.node
  );
  const scroller = element("div", { class: "fc-scroll", tabindex: 0 }, inner);
  const down = iconButton({
    className: "fc-down",
    label: "Scroll to bottom",
    name: "down",
    onClick: () =>
      scroller.scrollTo({ behavior: "smooth", top: scroller.scrollHeight }),
    size: 16,
  });
  const node = element("div", { class: "fc-thread" }, scroller, down);
  context.atTop = () => scroller.scrollTop <= 0;
  let drawn = new Map<string, HTMLElement>();
  let keys: readonly string[] = [];
  let latest: string | undefined;
  let place = "";
  let count = 0;
  let top = 0;
  const distance = () =>
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  const fresh = () => refreshed(context.state);
  const note = () => {
    down.classList.toggle("fc-away", fresh() && distance() > nearEnd);
  };
  scroller.addEventListener("scroll", () => {
    note();
    const reached = top > 0 && scroller.scrollTop <= 0;
    top = scroller.scrollTop;
    if (reached && context.state.page.name === "main") {
      loadOlder(context);
    }
  });
  inner.addEventListener("click", (event) => {
    const [target] = event.composedPath();
    const link = target instanceof Element ? target.closest("a") : null;
    const inside =
      link && !Object.hasOwn(link.dataset, "source") && !event.metaKey
        ? articleTarget(link.href, context.state.settings?.knowledgeBase?.url)
        : undefined;
    if (inside) {
      event.preventDefault();
      openHelp(inside);
    }
  });
  // A picture keeps its element when its group changes, so that it loads once.
  const files = new Map<string, HTMLElement>();
  const fileOf = (id: string, file: Attachment) => {
    const key = JSON.stringify([id, file]);
    const kept = files.get(key) ?? attachmentNode(file);
    if (file.address) {
      files.set(key, kept);
    }
    return kept;
  };
  const drawList = () => {
    const { state } = context;
    const { page, settings } = state;
    const labels = labelsOf(context);
    const past = page.name === "past";
    const messages = past
      ? state.past.messages.filter(({ transcript }) => !transcript)
      : timelineOf(state, labels);
    const groups = groupMessages(messages);
    const next = new Map<string, HTMLElement>();
    for (const [index, group] of groups.entries()) {
      const last = index === groups.length - 1;
      const look: Look = {
        avatars: settings?.shows.avatars !== false,
        fresh: fresh(),
        last,
      };
      const time = messageTime(
        group.at(-1)?.time ?? 0,
        settings?.locale ?? "en",
        labels.now
      );
      const key = JSON.stringify([
        group,
        look,
        time,
        labels.sent,
        settings?.shows,
        settings?.company,
      ]);
      next.set(key, drawn.get(key) ?? drawGroup(context, group, look, fileOf));
    }
    const order = [...next.keys()];
    if (
      order.length !== keys.length ||
      order.some((key, index) => key !== keys[index])
    ) {
      list.replaceChildren(...next.values());
    }
    drawn = next;
    keys = order;
    return messages.at(-1)?.id;
  };
  const draw = () => {
    const { state } = context;
    const { page, thread } = state;
    const stays = distance() <= nearEnd;
    const before = scroller.scrollHeight - scroller.scrollTop;
    const last = drawList();
    for (const part of [typing, choices, form]) {
      part.draw();
    }
    const here = `${state.phase} ${page.name === "past" ? page.id : page.name}`;
    const follows =
      stays ||
      here !== place ||
      last !== latest ||
      state.settings?.alwaysScroll;
    scroller.scrollTop = scroller.scrollHeight - (follows ? 0 : before);
    // Only the visitor's own scrolling loads older messages.
    top = scroller.scrollTop;
    // A short thread cannot be scrolled, so growing is the sign to look for older messages.
    const shown = thread.messages.filter(
      ({ transcript }) => !transcript
    ).length;
    if (
      page.name === "main" &&
      here === place &&
      !fresh() &&
      shown > count &&
      scroller.scrollTop <= 0
    ) {
      void loadThread(context, { force: true });
    }
    count = shown;
    place = here;
    latest = last;
    note();
  };
  return {
    draw,
    leave() {
      place = "";
    },
    node,
  };
};
