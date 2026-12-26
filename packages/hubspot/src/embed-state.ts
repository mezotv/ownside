import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { isText, listOf } from "@ownside/core/values";

import { answersOf, checksOf, isEmpty, runChecks } from "./embed-check.js";
import type {
  createLiveCheck,
  EmbedCheck,
  EmbedDays,
  EmbedProblem,
} from "./embed-check.js";
import {
  captchaName,
  emailName,
  isConsentName,
  isTextPart,
} from "./embed-parts.js";
import type { EmbedForm, Part } from "./embed-parts.js";
import { applyRules, decidingRule, hidesPart } from "./embed-rules.js";
import { createSteps } from "./embed-steps.js";
import { adoptAnswer, createAnswer, outranks } from "./embed-values.js";
import type { Answer, Origin } from "./embed-values.js";

/** What the rest of the form adds to its answers. */
interface StateExtras {
  blurred: (name: string) => void;
  /** Hears about every new answer. */
  changed: (name: string, origin: Origin) => void;
  focused: (name: string) => void;
  /** Checks that only some fields need, such as the upload of files. */
  moreChecks: (part: Part) => readonly EmbedCheck[];
}
interface StateHost {
  daysOf: (name: string) => EmbedDays | null | undefined;
  form: EmbedForm;
  live: ReturnType<typeof createLiveCheck>;
  query: ReadonlyMap<string, string>;
  redraw: () => void;
  signal: AbortSignal;
}
const typingPause = 500;
/** About one frame. A problem that shows at once moves what a visitor is clicking. */
const checkPause = 14;
/** Rules can depend on each other in a circle. */
const mostRounds = 25;
const elementRules = new Set(["hideElement", "showElement"]);
/** Neither a browser nor HubSpot fills in these. */
const ownAnswers = new Set(["file", "hidden", "legalBasisForProcessing"]);

/** The answers to the questions of a form, and what follows from them. */
export const createEmbedState = ({
  daysOf,
  form,
  live,
  query,
  redraw,
  signal,
}: StateHost) => {
  const steps = createSteps(form);
  const answers = new Map<string, Answer>();
  /** The step of each question, by the name of the question. */
  const homes = new Map<string, string>();
  /** The step of everything that rules can hide, by ID. */
  const places = new Map<string, string>();
  const waiting = new Map<string, () => void>();
  const runs = new Map<string, number>();
  /** The answers before HubSpot recognized the visitor. */
  const earlier = new Map<string, Pick<Answer, "origin" | "value">>();
  const visibility = form.rules.filter(({ kind }) => elementRules.has(kind));
  const isChecked = Boolean(form.settings.enabledLiveValidation);
  let extras: StateExtras | undefined;
  let isSettled = form.settings.shortenForm !== true;
  let known: ReadonlySet<string> = new Set();
  let shortened: readonly string[] = [];
  let met: ReadonlySet<string> = new Set();
  let unreachable: ReadonlySet<string> = new Set();
  let afterChecks: (() => void) | undefined;

  for (const [step, parts] of form.questions) {
    for (const part of parts) {
      if (part.kind !== "dataPrivacy") {
        places.set(part.id, step);
      }
      if (!isTextPart(part) && !answers.has(part.name)) {
        answers.set(part.name, createAnswer(part, query));
        homes.set(part.name, step);
      }
    }
  }
  const isConcealed = (part: Part) => {
    const rule = isSettled
      ? decidingRule(part.controlledBy, visibility, met)
      : undefined;
    return rule ? hidesPart(rule, met) : part.isConcealed;
  };
  const isLeftOut = ({ part }: Answer) =>
    unreachable.has(homes.get(part.name) ?? "") || isConcealed(part);
  /** A form asks for the email first, until HubSpot says what it can leave out. */
  const isPending = (part: Part) =>
    !isSettled &&
    !isTextPart(part) &&
    part.name !== emailName &&
    part.kind !== "emailConsent" &&
    !isConsentName(part.name);
  const isShortened = (part: Part) => known.has(part.name) || isPending(part);
  /** Whether the visitor does not see a part. Rows and buttons always show. */
  const isHidden = (part: Part) => {
    const place = places.get(part.id);
    return (
      place !== undefined &&
      (isShortened(part) || unreachable.has(place) || isConcealed(part))
    );
  };
  const settle = () => {
    for (let round = 0; round < mostRounds; round += 1) {
      const before = [...met].join(" ");
      met = applyRules(form.rules, (name) => {
        const answer = answers.get(name);
        return (
          answer && {
            isHidden: isShortened(answer.part) || isLeftOut(answer),
            isKnown: isShortened(answer.part),
            isLeftOut: isLeftOut(answer),
            values: answersOf(answer.value).filter(Boolean),
          }
        );
      });
      const { omitted, skipped } = steps.follow(met);
      unreachable = new Set([...omitted, ...skipped]);
      if ([...met].join(" ") === before) {
        return;
      }
    }
  };
  const shown = () =>
    [...answers.values()].filter(
      (item) => !isShortened(item.part) && !isLeftOut(item)
    );
  const inStep = (step = steps.current) =>
    shown().filter(({ part }) => homes.get(part.name) === step);
  const isChecking = () => inStep().some((answer) => answer.isChecking);
  const run = async (answer: Answer, days: EmbedDays | undefined) => {
    const { part } = answer;
    const { name } = part;
    const count = (runs.get(name) ?? 0) + 1;
    runs.set(name, count);
    answer.isChecking = true;
    redraw();
    const problems = await runChecks(
      [...checksOf(part, live, days), ...(extras?.moreChecks(part) ?? [])],
      answersOf(answer.value)
    );
    if (runs.get(name) !== count || signal.aborted) {
      return;
    }
    answer.isChecking = false;
    answer.problems = problems;
    redraw();
    if (afterChecks && !isChecking()) {
      const proceed = afterChecks;
      afterChecks = undefined;
      proceed();
    }
  };
  /** Check an answer soon. Until then, its last problems stay. */
  const check = (answer: Answer, pause = checkPause) => {
    const { name } = answer.part;
    waiting.get(name)?.();
    if (isChecked && name !== captchaName) {
      // Rules that arrive during the pause count from the next check.
      const days = daysOf(name) ?? undefined;
      waiting.set(
        name,
        later(signal, pause, () => {
          void run(answer, days);
        })
      );
    }
  };
  settle();
  const set = (name: string, value: Value, origin: Origin) => {
    const answer = answers.get(name);
    if (!answer || outranks(answer.origin, origin)) {
      return;
    }
    Object.assign(answer, {
      isDirty: true,
      isTouched: true,
      origin,
      problems: [],
      value,
    });
    settle();
    const isTyping = origin === "visitor" && !isEmpty(answersOf(value));
    check(answer, isTyping ? typingPause : checkPause);
    extras?.changed(name, origin);
    redraw();
  };
  return {
    answers,
    blur(name: string) {
      const answer = answers.get(name);
      if (answer) {
        answer.isDirty = true;
        answer.isFocused = false;
        check(answer);
        extras?.blurred(name);
        redraw();
      }
    },
    checkAll() {
      for (const answer of answers.values()) {
        check(answer);
      }
    },
    extend(more: StateExtras) {
      extras = more;
    },
    focus(name: string) {
      const answer = answers.get(name);
      if (answer) {
        answer.isFocused = true;
        answer.isTouched = true;
        extras?.focused(name);
      }
    },
    /** Take back the answers that HubSpot knew. */
    forget() {
      for (const [name, answer] of answers) {
        if (answer.origin === "known") {
          const { origin = "none", value = "" } = earlier.get(name) ?? {};
          Object.assign(answer, { origin, problems: [], value });
        }
      }
      settle();
      redraw();
    },
    /** Whether HubSpot filled in an answer. */
    get hasKnown() {
      return [...answers.values()].some(({ origin }) => origin === "known");
    },
    isChecking,
    isHidden,
    get isSettled() {
      return isSettled;
    },
    /** Show the problems of every question, also of those that nobody touched. */
    markAll() {
      for (const answer of answers.values()) {
        answer.isDirty = true;
      }
    },
    /** Show the problems of the current step. */
    markStep() {
      for (const [name, answer] of answers) {
        if (homes.get(name) === steps.current) {
          answer.isDirty = true;
        }
      }
    },
    /** Fill in the answers that HubSpot knows of a visitor. */
    recognize(values: Fields) {
      for (const [name, given] of Object.entries(values)) {
        const answer = answers.get(name);
        if (
          answer &&
          answer.part.kind !== "legalBasisForProcessing" &&
          !(answer.part.kind === "hidden" && answer.origin === "default") &&
          !outranks(answer.origin, "known")
        ) {
          const { origin, value } = answer;
          const texts = isText(given)
            ? given.split(";").map((text) => text.trim())
            : listOf(given).map(String);
          earlier.set(name, { origin, value });
          set(name, adoptAnswer(answer.part, texts), "known");
        }
      }
    },
    /** The text for the whole form that its problems call for. */
    get refusal() {
      const keys = shown().flatMap(({ problems }) =>
        problems.map(({ key }) => key)
      );
      const first = keys.find(
        (key) => key === "REQUIRED_FIELD" || key === "BLOCKED_EMAIL"
      );
      if (first) {
        return first === "REQUIRED_FIELD"
          ? "MISSING_REQUIRED_FIELDS"
          : "BLOCKED_EMAIL";
      }
      return keys.length > 0 && !steps.isAlone ? "FIELD_ERRORS" : undefined;
    },
    /** A problem that only the server found. */
    refuse(name: string, problem: EmbedProblem) {
      const answer = answers.get(name) ?? answers.get(`LEGAL_CONSENT.${name}`);
      if (answer) {
        waiting.get(answer.part.name)?.();
        runs.set(answer.part.name, (runs.get(answer.part.name) ?? 0) + 1);
        answer.problems = [problem];
        answer.isChecking = false;
      }
    },
    /** Fill in what this browser remembers. */
    restore(values: Fields) {
      for (const [name, value] of Object.entries(values)) {
        const answer = answers.get(name);
        if (answer && !ownAnswers.has(answer.part.kind)) {
          set(name, value, "stored");
        }
      }
    },
    set,
    /** Leave out the questions whose answers HubSpot has already. */
    shorten(names: readonly string[]) {
      shortened = names.filter((name) => answers.has(name));
      known = new Set(shortened.filter((name) => !isConsentName(name)));
      isSettled = true;
      settle();
      redraw();
    },
    /** The questions that HubSpot told the form to leave out. */
    get shortened() {
      return shortened;
    },
    /** Answers to questions that the visitor may see. */
    shown,
    /** What the answers to the questions of a step are like. */
    stateOf(step: string) {
      const items = inStep(step);
      return {
        isChecking: items.some((answer) => answer.isChecking),
        isWrong: items.some(({ problems }) => problems.length > 0),
      };
    },
    /** The first question of the step with a problem. */
    get stepProblem() {
      return inStep().find(({ problems }) => problems.length > 0)?.part;
    },
    steps,
    /** Run a task as soon as no check of the step is running. */
    whenChecked(task: () => void) {
      if (isChecking()) {
        afterChecks = task;
      } else {
        task();
      }
    },
  };
};
export type EmbedState = ReturnType<typeof createEmbedState>;
