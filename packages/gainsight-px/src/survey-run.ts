import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";

import type { EngagementTools } from "./engagement-tools.js";
import type { Engagement } from "./engagement.js";
import { publicFacts } from "./engagement.js";
import type { Modal } from "./modal.js";
import type { LoadFace } from "./survey-choices.js";
import { nextAction } from "./survey-conditions.js";
import type { SurveyAnswers } from "./survey-conditions.js";
import {
  coversPage,
  dressSurvey,
  hasPages,
  hasScore,
  placeSurvey,
} from "./survey-frame.js";
import { SurveyPage } from "./survey-page.js";
import type { SurveyContext, SurveyStep } from "./survey-parts.js";
import { SurveyReporter } from "./survey-reporter.js";
import { createSteps, ordered } from "./survey-steps.js";
import { holdFocus } from "./tabbing.js";

const drawnDelay = 500;
/** The loaded faces and the size that was reported last. Both outlive a survey. */
export interface SurveyMemory {
  height?: number;
  readonly loadFace: LoadFace;
  width?: number;
}
const answersOf = (steps: SurveyStep[]): SurveyAnswers =>
  new Map(
    steps.flatMap((step) => {
      const { choices, selected } = step.read();
      const chosen = choices ?? (selected ? [selected] : undefined);
      return chosen ? [[step.id, chosen] as const] : [];
    })
  );

/** One survey, from its first question to the moment it closes. */
export class SurveyRun {
  readonly #engagement: Engagement;
  readonly #modal: Modal;
  readonly #pages: SurveyPage[];
  readonly #reporter: SurveyReporter;
  readonly #memory: SurveyMemory;
  readonly #steps: SurveyStep[];
  readonly #tools: EngagementTools;
  readonly #watcher: MutationObserver;
  #isCompleted = false;
  #isSent = false;
  #page = 0;
  #step = 0;
  constructor(
    engagement: Engagement,
    tools: EngagementTools,
    memory: SurveyMemory
  ) {
    const { finish, host, modals, reporter } = tools;
    this.#engagement = engagement;
    this.#tools = tools;
    this.#memory = memory;
    this.#reporter = new SurveyReporter(engagement, host, reporter.desktop);
    const context: SurveyContext = {
      box: () => this.#modal.content,
      engagement,
      onClose: () => this.close(),
      onSnooze: ({ id, sequenceNumber }) =>
        reporter.snooze(engagement, {
          id: String(id),
          sequence: sequenceNumber,
        }),
      settings: host.settings,
      signal: () => this.#modal.signal,
    };
    this.#steps = createSteps(context, memory.loadFace, {
      onContentRead: (isLast) => (isLast ? this.close() : this.#nextStep()),
      onQuestion: () => this.#sendStep(),
      onScore: () => {
        this.#nextStep();
        this.#sendScores();
      },
    });
    this.#pages = this.#createPages(context);
    this.#modal = modals.open({
      content: document.createDocumentFragment(),
      isKept: reporter.desktop.isOn,
      onClosed: () => this.#closed(),
      onClosing: () => finish(engagement.type),
    });
    this.#watcher = new MutationObserver(() => this.#resized());
    this.#open();
  }
  get #content() {
    return this.#engagement.content;
  }
  #createPages(context: SurveyContext) {
    const { surveyPages } = this.#content;
    const list = ordered(surveyPages);
    const asksContact = Boolean(this.#content.showContactMeMessage);
    const pages = list.map(
      (fields) => new SurveyPage(fields, context, false, () => this.#sendPage())
    );
    const places = new Map(pages.map((page) => [page.id, page]));
    for (const step of this.#steps) {
      places.get(String(step.fields.surveyPageId))?.steps.push(step);
    }
    const last = pages.findLast(({ isContent }) => !isContent);
    if (last) {
      last.asksContact = asksContact;
    }
    return pages;
  }
  /** The first page or the first question. */
  #first() {
    return hasPages(this.#content) ? this.#pages[0] : this.#steps[0];
  }
  #current() {
    return hasPages(this.#content)
      ? this.#pages[this.#page]
      : this.#steps[this.#step];
  }
  #open() {
    const { host, reporter } = this.#tools;
    const { hub, settings, signal } = host;
    const { desktop } = reporter;
    const modal = this.#modal;
    const { closeButton, content: box } = modal;
    this.#updateContact();
    dressSurvey(modal, this.#content, settings, desktop.isOn, () => {
      const first = this.#first();
      box.dataset.stepId = first?.id ?? "";
      box.dataset.stepIndex = "1";
      return first?.draw() ?? document.createElement("div");
    });
    // An answer that was chosen counts, also when the person leaves.
    closeButton.addEventListener(
      "click",
      () => {
        const { selected } = this.#steps[this.#step]?.read() ?? {};
        const isScore = hasScore(this.#engagement.type);
        if (isScore && !this.#isSent && selected !== null) {
          this.#sendScores();
        }
      },
      { capture: true, signal: modal.signal }
    );
    if (coversPage(this.#content)) {
      const target = { focus: () => this.#current()?.focus() };
      holdFocus(box, target, modal.signal);
    }
    box.focus({ preventScroll: true });
    this.#watcher.observe(box, {
      attributeFilter: ["style", "class"],
      childList: true,
      subtree: true,
    });
    signal.addEventListener("abort", () => this.release(), { once: true });
    window.addEventListener("resize", () => this.#announceSize(), {
      signal: modal.signal,
    });
    if (settings.is("clientSideEngagementTracking")) {
      reporter.progress(this.#engagement, 1);
    }
    later(host.run.signal, drawnDelay, () => {
      hub.emit("engagementPostRender", this.#sizeFacts());
      reporter.drawn(this.#engagement, box.getBoundingClientRect());
    });
  }
  /** Stop watching the box. PX goes on until another survey opens. */
  release() {
    this.#watcher.disconnect();
  }
  #sizeFacts(): Fields {
    const { autoHeight, height, width } = this.#content;
    const area = this.#modal.content.getBoundingClientRect();
    return {
      engagementId: this.#engagement.id,
      engagementType: this.#engagement.type,
      fixedHeight: autoHeight ? area.height : height,
      fixedWidth: width,
      height: area.height,
      width: area.width,
    };
  }
  #announceSize() {
    this.#tools.host.hub.emit("engagementResize", this.#sizeFacts());
  }
  #resized() {
    const { host, reporter } = this.#tools;
    const box = this.#modal.content;
    const area = box.getBoundingClientRect();
    if (
      area.width === this.#memory.width &&
      area.height === this.#memory.height
    ) {
      return;
    }
    if (!host.settings.is("disableEngagementReposition")) {
      placeSurvey(box, this.#content, host.settings);
    }
    this.#memory.height = area.height;
    this.#memory.width = area.width;
    this.#announceSize();
    reporter.drawn(this.#engagement, area);
  }
  /** Replace what shows, or close when nothing follows. */
  #replace(
    previous: SurveyPage | SurveyStep | undefined,
    next: SurveyPage | SurveyStep | undefined,
    index: number
  ) {
    previous?.hide();
    if (!next) {
      this.close();
      return;
    }
    const box = this.#modal.content;
    box.append(next.draw());
    box.dataset.stepId = next.id;
    box.dataset.stepIndex = String(index + 1);
    box.focus({ preventScroll: true });
  }
  #nextStep() {
    const previous = this.#steps[this.#step];
    this.#step += 1;
    this.#replace(previous, this.#steps[this.#step], this.#step);
  }
  #sendScores() {
    const answers = this.#steps
      .filter(({ type }) => type !== "CONTENT")
      .map((step) => ({ answer: step.read(), step }));
    this.#isSent = true;
    this.#isCompleted = true;
    if (answers.at(-1)?.answer.selected !== null) {
      this.#reporter.scores(answers);
    }
  }
  #sendStep() {
    const step = this.#steps[this.#step];
    if (!step) {
      return;
    }
    const isLast = !this.#steps
      .slice(this.#step + 1)
      .some(({ type }) => type !== "CONTENT");
    this.#isCompleted = isLast;
    this.#nextStep();
    const answer = step.read();
    const contact = answer.contact ?? null;
    this.#reporter.step(step, answer, { contact, isLast });
    if (isLast) {
      this.#reporter.completed();
    }
  }
  /** Ask for contact on a page only when the survey can end there. */
  #updateContact() {
    const page = this.#pages[this.#page];
    const condition = parseFields(textOf(page?.fields.nextStepCondition));
    if (!page || !condition) {
      return;
    }
    const { type, value } = fieldsOf(condition.defaultConditionAction);
    const { stepConditionSet } = condition;
    page.asksContact =
      Array.isArray(stepConditionSet) &&
      stepConditionSet.length === 0 &&
      type === "CLOSE" &&
      value === "END_SURVEY" &&
      Boolean(this.#content.showContactMeMessage);
  }
  /** Follow the conditions of a page. Returns whether they end the survey. */
  #follow(page: SurveyPage, condition: string) {
    const rules = parseFields(condition);
    if (!rules) {
      return false;
    }
    const answers = page.isContent ? new Map() : answersOf(page.steps);
    const { type, value } = nextAction(rules, answers);
    if (type === "CLOSE") {
      this.#replace(page, undefined, 0);
      return true;
    }
    const index = this.#pages.findIndex(({ id }) => id === String(value));
    const next = this.#pages[index];
    if (type === "GO_TO_STEP" && next) {
      const number = page.steps.at(-1)?.number?.();
      this.#page = index;
      this.#updateContact();
      this.#replace(page, next, index);
      if (number !== undefined) {
        next.renumber(number + 1);
      }
    }
    return false;
  }
  #sendPage() {
    const index = this.#page;
    const page = this.#pages[index];
    if (!page) {
      return;
    }
    const condition = textOf(page.fields.nextStepCondition);
    const { contact } = page;
    let isEnding = false;
    if (condition) {
      isEnding = this.#follow(page, condition);
    } else {
      this.#page += 1;
      this.#replace(page, this.#pages[this.#page], this.#page);
    }
    // PX looks at the page that shows now, not at the one that was sent.
    const isLast = this.#page === this.#pages.length - 1;
    this.#isCompleted = isLast;
    const [first] = page.steps;
    if (page.isContent && !(isEnding && first)) {
      return;
    }
    if (page.isContent && first) {
      this.#reporter.ended(first, { contact, isLast });
    } else {
      this.#reporter.page(page.steps, {
        contact,
        isLast,
        isLastQuestion: !this.#pages
          .slice(index + 1)
          .some(({ isContent }) => !isContent),
      });
    }
    if (isLast) {
      this.#reporter.completed();
    }
  }
  close() {
    this.#modal.close();
  }
  #closed() {
    const { host, reporter } = this.#tools;
    const { hub, run } = host;
    host.settings.root.classList.remove("apt-vex");
    later(run.signal, drawnDelay, () =>
      reporter.trackClosed(this.#engagement, this.#isCompleted)
    );
    for (const name of ["SURVEY_CLOSED", "surveyClosed"]) {
      hub.notify(name);
      hub.emit(name, publicFacts(this.#engagement, "Closed"));
    }
  }
}
