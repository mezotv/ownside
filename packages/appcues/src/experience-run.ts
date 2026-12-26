import { copyValue, isPresent, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { standardActions } from "./experience-actions.js";
import type { Orders } from "./experience-content.js";
import { containerId, containerTag, whenRemoved } from "./experience-find.js";
import type { Navigator } from "./experience-navigation.js";
import { describeExperience, describeStep } from "./experience-reports.js";
import type { HookEntry, Hooks, StepHost, StepRun } from "./experience-step.js";
import { createStep } from "./experience-step.js";
import { standardTraits } from "./experience-traits.js";
import type {
  ActionCallback,
  Experience,
  StepData,
  StopReason,
  Trait,
  TraitContext,
  TraitData,
} from "./experience-types.js";
import { compareTraits, currentTrait } from "./experience-update.js";
import type { Themes } from "./themes.js";

/** What experiences can do outside their own content. */
export interface ExperienceBridge {
  getUserProfile: () => Fields;
  sendCustomEvent: (name: string, properties?: Fields) => void;
  sendEvent: (name: string, properties: Fields) => void;
  showFlow: (request: Fields) => void;
  updateUserProfile: (properties: Fields) => void;
}
export interface ExperienceParts {
  accountId: string;
  /** Actions of the site, by the name that an experience uses. */
  actions: Map<string, ActionCallback>;
  bridge: ExperienceBridge;
  navigator: Navigator;
  signal: AbortSignal;
  themes: Themes;
  traits: Map<string, Trait>;
}

interface RunParts {
  context: () => StepHost["context"];
  controls: TraitContext["step"][];
  createRun: (step: StepData, isAgain: boolean) => StepRun;
  finish: () => void;
  obtain: (stepId: string) => StepRun | undefined;
  /** The context of a trait of the whole experience, which has no step of its own. */
  outside: (first: TraitContext["step"], config?: Fields) => TraitContext;
  runHooks: (name: "experience.begin" | "experience.end") => Promise<void>;
  stop: (reason?: StopReason) => void;
}

const events = [
  "keypress",
  "keydown",
  "keyup",
  "click",
  "dblclick",
  "input",
  "change",
  "submit",
];
const inherited =
  ":host { all: initial; font-family: inherit; display: inline; }";

const sheetOf = (text: string) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  return sheet;
};
const applyTheme = async (
  container: HTMLElement,
  themes: Themes,
  theme: string
) => {
  container.setAttribute("themeId", theme);
  const root = container.shadowRoot;
  if (!root) {
    return;
  }
  // Content without its theme would flash, so it waits invisibly.
  root.adoptedStyleSheets = [
    sheetOf(inherited),
    sheetOf("* { visibility: hidden; }"),
  ];
  const { sheets } = await themes.experience(theme);
  if (container.getAttribute("themeId") === theme) {
    root.adoptedStyleSheets = [inherited, ...sheets].map(sheetOf);
  }
};

/** The element that holds the content of an experience, apart from page styles. */
const createContainer = (
  id: string,
  { accountId, themes }: ExperienceParts,
  theme: string | undefined
) => {
  const container = document.createElement(containerTag);
  container.id = containerId(id);
  container.setAttribute("accountId", accountId);
  const root = container.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [sheetOf(inherited)];
  for (const name of events) {
    container.addEventListener(name, (event) => event.stopPropagation());
  }
  if (theme) {
    void applyTheme(container, themes, theme);
  }
  return container;
};

/** Content that belongs at the start of the page, before everything else. */
const goesFirst = ({ steps }: Experience) =>
  steps.length > 0 &&
  steps.every(({ traits }) =>
    traits.some(
      ({ config, type }) =>
        type === "@appcues/floating" && config.documentPlacement === "start"
    )
  );

const themeOf = ({ theme, themeSystem }: Fields) =>
  themeSystem || !theme ? undefined : String(theme);

/**
 * Runs one experience until all its steps have ended. One that was paused keeps the
 * `earlier` instance ID and does not count as started again.
 */
export const createExperienceRun = (
  parts: ExperienceParts,
  experience: Experience,
  onEnd: () => void,
  earlier?: string
) => {
  const { actions, bridge, navigator, traits } = parts;
  const { data, id } = experience;
  const ended = new AbortController();
  const signal = AbortSignal.any([parts.signal, ended.signal]);
  const instanceId = earlier ?? crypto.randomUUID();
  const own = new Map<string, ActionCallback>();
  const hooks: Hooks = new Map();
  const orders: Orders = new Map();
  const references = {
    campaignId: data.campaignId ?? null,
    tacticId: data.tacticId ?? null,
  };
  let container: HTMLElement | undefined;
  let hasStarted = earlier !== undefined;
  let isOver = false;
  let watching = new AbortController();
  // The steps that can still run. A step that ends early is made again when it is needed.
  const steps = new Map<string, StepRun>();
  const passed = new Set<string>();

  const register =
    (scope: string, target: Hooks) =>
    (trait: TraitData): void => {
      // An earlier trait can withdraw consent.
      if (parts.signal.aborted) {
        return;
      }
      const { config, type } = trait;
      const setUp = traits.get(type) ?? standardTraits.get(type);
      setUp?.(
        {
          addHook(name, run) {
            const entry: HookEntry = { run, trait };
            target.set(name, [...(target.get(name) ?? []), entry]);
          },
          registerAction(name, action) {
            own.set(`${scope}.${type}.${name}`, action);
          },
        },
        config
      );
    };
  const actionOf = (stepId: string, type: string) =>
    own.get(`${id}.${type}`) ??
    own.get(`${stepId}.${type}`) ??
    actions.get(type) ??
    standardActions.get(type);

  const send = (name: string, details?: Fields, instance?: string) =>
    bridge.sendEvent(name, {
      ...describeExperience(experience, instance, name),
      ...details,
    });

  const place = () => {
    container = createContainer(id, parts, themeOf(experience.data));
    if (goesFirst(experience)) {
      document.body.prepend(container);
    } else {
      document.body.append(container);
    }
  };
  /** Other scripts sometimes empty the page. Put the content back then. */
  const watch = () => {
    watching = new AbortController();
    const active = AbortSignal.any([signal, watching.signal]);
    whenRemoved(
      active,
      () => (container?.isConnected ? [container] : []),
      () => {
        place();
        for (const step of steps.values()) {
          void step.redraw();
        }
        watch();
      }
    );
  };
  let handOver: (() => void) | undefined;
  /** These call each other in a circle, so they find each other here. */
  const run: RunParts = {
    context: () => ({
      ...bridge,
      getAction: (type) => actionOf("", type),
      getExperienceId: () => id,
      getLocaleId: () => experience.locale,
      getWindowReference: () => window,
      navigation: navigator.forStep(id, undefined, references),
      showFlow: (request) => bridge.showFlow({ ...references, ...request }),
      steps: run.controls,
    }),
    controls: experience.steps.map(({ data: config, id: stepId }) => {
      const current = () => run.obtain(stepId);
      const control: TraitContext["step"] = {
        dismissExperience: () => current()?.control.dismissExperience(),
        extendedEvent: (name, details) =>
          current()?.control.extendedEvent(name, details),
        getConfig: () =>
          experience.steps.find((step) => step.id === stepId)?.data ?? config,
        interaction: (type, details) =>
          current()?.control.interaction(type, details),
        querySelector: (selector) =>
          current()?.control.querySelector(selector) ?? [],
        recover: (error) => current()?.control.recover(error),
        seen: () => current()?.control.seen(),
        setStepContainerTarget: (target) =>
          current()?.control.setStepContainerTarget(target),
        snoozeExperience: () => current()?.control.snoozeExperience(),
        start: () => current()?.control.start(),
        stop: (onStopped, reason) =>
          steps.get(stepId)?.control.stop(onStopped, reason),
        targetResolved: (details) => current()?.control.targetResolved(details),
      };
      return control;
    }),
    createRun: (step, isAgain) =>
      createStep(
        {
          actionOf,
          client: parts.signal,
          context: run.context(),
          experience,
          handOver: () => handOver?.(),
          hooks,
          navigation: (stepId) => navigator.forStep(id, stepId, references),
          orders,
          register(target, list) {
            for (const trait of target.traits) {
              // Some traits only count for the first time that a step shows.
              if (!(trait.once && isAgain)) {
                register(target.id, list)(trait);
              }
            }
          },
          replace(stepId, target) {
            const holder = createContainer(
              stepId,
              parts,
              themeOf(experience.data)
            );
            target.replaceWith(holder);
            return holder;
          },
          // Appcues gives a repeated step no instance ID.
          report: (target, name, details) =>
            send(
              name,
              { ...describeStep(target), ...details },
              isAgain && name !== "experience_dismissed"
                ? undefined
                : instanceId
            ),
          root: () => container,
          signal,
          started() {
            if (!hasStarted) {
              hasStarted = true;
              send("experience_started", undefined, instanceId);
            }
          },
          stop: (reason) => run.stop(reason),
          stopped(target, reason) {
            if (isOver) {
              if ([...steps.values()].every((entry) => entry.isEnded())) {
                ended.abort();
                onEnd();
              }
              return;
            }
            if ([...steps.values()].some((entry) => !entry.isEnded())) {
              steps.delete(target.id);
              passed.add(target.id);
              return;
            }
            if (reason !== "error" && reason !== "return") {
              send("experience_completed", undefined, instanceId);
            }
            run.finish();
            ended.abort();
            onEnd();
          },
        },
        step
      ),
    finish() {
      isOver = true;
      watching.abort();
      container?.remove();
      void run.runHooks("experience.end");
    },
    obtain(stepId) {
      const known = steps.get(stepId);
      if (known || isOver) {
        return known;
      }
      const step = experience.steps.find((entry) => entry.id === stepId);
      if (step) {
        steps.set(stepId, run.createRun(step, passed.has(stepId)));
      }
      return steps.get(stepId);
    },
    outside: (first, config = {}) => ({
      ...run.context(),
      getContainer: () => container?.shadowRoot ?? undefined,
      getTraitConfig: () => config,
      querySelector: () => [],
      // Only a step has errors that can be reported.
      reportError: () => crypto.randomUUID(),
      signal,
      step: first,
      stopExperience: () => run.stop(),
      updateRootStyle: () => null,
      updateStyle: () => null,
    }),
    async runHooks(name) {
      const [first] = run.controls;
      if (!first) {
        return;
      }
      for (const entry of hooks.get(name) ?? []) {
        if (parts.signal.aborted && name !== "experience.end") {
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- Traits run one after the other.
        await entry.run(
          run.outside(
            first,
            currentTrait(experience.traits, entry.trait).config
          )
        );
      }
    },
    stop(reason) {
      if (isOver) {
        return;
      }
      const isCompleted = !["dismissed", "navigation", "return"].includes(
        String(reason)
      );
      if (isCompleted) {
        send("experience_completed", undefined, instanceId);
      }
      for (const step of steps.values()) {
        void step.stop(reason);
      }
      run.finish();
    },
  };

  return {
    experience,
    instanceId,
    start() {
      for (const step of experience.steps) {
        steps.set(step.id, run.createRun(step, false));
      }
      for (const trait of experience.traits) {
        register(id, hooks)(trait);
      }
      if (isOver) {
        return;
      }
      const advance = own.get(`${id}.@appcues/sequential.next`);
      const [first] = run.controls;
      if (advance && first) {
        // A page that a later step waits for replaces the target of this step.
        handOver = () => {
          void advance({}, run.outside(first));
        };
      }
      place();
      watch();
      void run.runHooks("experience.begin");
    },
    stop: run.stop,
    /** Take new data over without a new start. */
    update(next: Experience) {
      const changes = {
        experience: compareTraits(experience.traits, next.traits),
        isOtherTheme: experience.data.theme !== next.data.theme,
      };
      Object.assign(experience, next);
      const theme = themeOf(next.data);
      if (changes.isOtherTheme && theme && container) {
        void applyTheme(container, parts.themes, theme);
      }
      for (const step of next.steps) {
        void steps.get(step.id)?.update(step, changes);
      }
    },
  };
};
export type ExperienceRun = ReturnType<typeof createExperienceRun>;
/** Compare the data of two answers. */
export const isSameData = (one: Fields, two: Fields) =>
  JSON.stringify(copyValue(one)) === JSON.stringify(copyValue(two)) &&
  listOf(one.steps).length > 0 &&
  isPresent(one.id);
