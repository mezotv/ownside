import { later } from "@ownside/core/client";
import { isPresent, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { matchesAnyAddress } from "./addresses.js";
import { createBindings, makeAccessible } from "./experience-bindings.js";
import type { Orders } from "./experience-content.js";
import { prepareContent } from "./experience-content.js";
import { queryAll, queryContent } from "./experience-find.js";
import { isOtherPage, plainAddress, shortened } from "./experience-reports.js";
import { applyStyles, drawContent } from "./experience-tree.js";
import type {
  ActionCallback,
  Experience,
  HookCallback,
  HookName,
  StepControl,
  StepData,
  StopReason,
  TraitContext,
  TraitData,
} from "./experience-types.js";
import { currentTrait, describeUpdate } from "./experience-update.js";
import type { StepUpdate } from "./experience-update.js";

export interface HookEntry {
  run: HookCallback;
  trait: TraitData;
}
export type Hooks = Map<HookName, HookEntry[]>;
type StepStatus =
  | "beginning"
  | "destroyed"
  | "ended"
  | "failed"
  | "idle"
  | "rendered"
  | "stopping";

/** The experience that a step belongs to. */
export interface StepHost {
  /** Members of the context that do not depend on the step. */
  context: Omit<
    TraitContext,
    | "getContainer"
    | "getTraitConfig"
    | "querySelector"
    | "reportError"
    | "signal"
    | "step"
    | "stopExperience"
    | "updateRootStyle"
    | "updateStyle"
  >;
  experience: Experience;
  actionOf: (stepId: string, type: string) => ActionCallback | undefined;
  /** Ends when the client stops. */
  client: AbortSignal;
  hooks: Hooks;
  /** The next step waits for the page that is open now. */
  handOver: () => void;
  navigation: (stepId: string) => TraitContext["navigation"];
  orders: Orders;
  register: (step: StepData, hooks: Hooks) => void;
  report: (step: StepData, name: string, details?: Fields) => void;
  root: () => HTMLElement | undefined;
  signal: AbortSignal;
  /** All content of the first step is on the page. */
  started: () => void;
  stop: (reason?: StopReason) => void;
  stopped: (step: StepData, reason: StopReason | undefined) => void;
  /** Put a container where an element of the page is, and return it. */
  replace: (stepId: string, place: Element) => HTMLElement;
}

interface StepParts {
  begin: () => Promise<void>;
  bindings: ReturnType<typeof createBindings>;
  clearErrors: () => void;
  context: (trait?: TraitData) => TraitContext;
  control: StepControl;
  destroy: () => void;
  fail: (recovers?: boolean) => Promise<void>;
  handleError: (details: Fields) => void;
  recover: (errorId: string | undefined) => void;
  removeContent: () => void;
  render: (own: number) => Promise<void>;
  restart: () => Promise<void>;
  run: (name: HookName, only?: Set<string>) => Promise<void>;
  stop: (onStopped?: () => void, reason?: StopReason) => Promise<void>;
}

const errorDelay = 1000;
const settling = new Set([
  "root_missing",
  "target_duplicated",
  "target_not_found",
]);
const isRemoval = (message: Value) =>
  textOf(message)?.startsWith("Target got removed") === true;
/** The address that a step waits for before it starts. */
export const waitPattern = (step: StepData | undefined) => {
  const config = step?.traits.find(
    ({ type }) => type === "@appcues/navigation"
  )?.config;
  return config?.type === "waitForUrl" ? textOf(config.urlPattern) : undefined;
};

/** Runs one step: its traits, its content and its errors. */
export const createStep = (host: StepHost, step: StepData) => {
  const { experience } = host;
  const hooks: Hooks = new Map();
  const overrides = new Map<string, Fields>();
  const ended = new AbortController();
  const signal = AbortSignal.any([host.signal, ended.signal]);
  const isMarkup = () => step.contentType === "text/html";
  const prepare = () =>
    isMarkup() ? step.content : prepareContent(step, host.orders);
  let prepared = prepare();
  const position = experience.steps.indexOf(step);
  const ownPattern = waitPattern(step);
  const nextPattern = waitPattern(experience.steps[position + 1]);
  let status: StepStatus = "idle";
  // Every new attempt gets a new turn, so that work of an earlier one is dropped.
  let turn = 0;
  let registered = false;
  let wantsSeen = false;
  let sentSeen = false;
  let hasFailed = false;
  let reportedError = false;
  let shownAddress: string | undefined;
  let pending:
    | { address: string; cancel: () => void; details: Fields }
    | undefined;
  let holder: HTMLElement | undefined;
  let ownRoot: HTMLElement | undefined;
  let running = 0;
  let queued: (() => void)[] = [];
  let targets = new Set<Value>();
  let extended = new Set<string>();

  const root = () => ownRoot ?? host.root();
  const container = () => root()?.shadowRoot ?? undefined;
  const isCurrent = (own: number) => own === turn && !signal.aborted;

  const busy = (task: () => void) => {
    running += 1;
    try {
      task();
    } finally {
      running -= 1;
      if (running === 0) {
        const waiting = queued;
        queued = [];
        for (const run of waiting) {
          run();
        }
      }
    }
  };
  const sendError = (details: Fields, moved = false) => {
    const { errorId, message, reason, selector, targetId } = details;
    const address = plainAddress(shownAddress);
    host.report(step, "step_error", {
      errorId,
      message,
      ...(isPresent(reason) ? { reason } : null),
      ...(isPresent(selector) ? { selector: shortened(selector) } : null),
      ...(isPresent(targetId) ? { targetId } : null),
      ...(address === undefined ? null : { pageUrl: shortened(address) }),
      ...(moved ? { pageChanged: true } : null),
    });
  };
  const flushError = () => {
    if (!pending) {
      return;
    }
    const { address, cancel, details } = pending;
    pending = undefined;
    cancel();
    const moved =
      isOtherPage(shownAddress, address) ||
      ((isRemoval(details.message) || sentSeen) &&
        isOtherPage(shownAddress, location.href));
    sendError(details, moved);
  };
  /** Send only the first error of an attempt. Lost targets get a second to return. */
  const noteError = (details: Fields) => {
    if (reportedError) {
      return;
    }
    reportedError = true;
    if (settling.has(String(details.reason))) {
      pending = {
        address: location.href,
        cancel: later(signal, errorDelay, flushError),
        details,
      };
    } else {
      sendError(details);
    }
  };

  let errorsHandled = 0;
  let wantsRecovery = false;
  let recoveredError: string | undefined;
  let isComplete = false;
  const whenFree = (task: () => void) => {
    if (running > 0) {
      queued.push(task);
    } else {
      task();
    }
  };

  /** These call each other in a circle, so they find each other here. */
  const parts: StepParts = {
    async begin() {
      turn += 1;
      const own = turn;
      status = "beginning";
      try {
        await parts.run("step.prebegin");
        if (isCurrent(own)) {
          await parts.run("step.begin");
        }
        if (isCurrent(own)) {
          if (ownPattern) {
            shownAddress = location.href;
          }
          await parts.render(own);
        }
      } catch {
        if (isCurrent(own)) {
          parts.destroy();
        }
      }
    },
    bindings: createBindings({
      busy,
      context: () => parts.context(),
      find: (type) => host.actionOf(step.id, type),
      locale: experience.locale,
      signal: host.client,
    }),
    clearErrors() {
      pending?.cancel();
      pending = undefined;
      reportedError = false;
      hasFailed = false;
      wantsRecovery = false;
      targets = new Set();
      shownAddress = location.href;
    },
    context: (trait) => ({
      ...host.context,
      getAction: (type) => host.actionOf(step.id, type),
      getContainer: container,
      getTraitConfig: () => trait?.config ?? {},
      navigation: host.navigation(step.id),
      querySelector: (selector) => queryAll(container(), step.id, selector),
      reportError(message, details = {}) {
        const errorId = crypto.randomUUID();
        parts.handleError({ ...details, errorId, message });
        return errorId;
      },
      signal,
      step: parts.control,
      stopExperience: () => whenFree(() => host.stop()),
      updateRootStyle(styles, { forceUpdate = false } = {}) {
        if (forceUpdate || ownRoot) {
          applyStyles(root(), styles);
        }
      },
      updateStyle(id, styles) {
        overrides.set(id, { ...overrides.get(id), ...styles });
        applyStyles(
          holder?.querySelector(`#${CSS.escape(id)}`) ?? undefined,
          styles
        );
      },
    }),
    control: {
      dismissExperience() {
        host.report(step, "experience_dismissed");
        whenFree(() => host.stop("dismissed"));
      },
      extendedEvent(name, details) {
        if (!extended.has(name)) {
          extended = new Set([...extended, name]);
          host.report(step, name, details);
        }
      },
      getConfig: () => step.data,
      interaction: (interactionType, interactionData) =>
        host.report(step, "step_interaction", {
          interactionData,
          interactionType,
        }),
      querySelector: (selector) => queryContent(container(), step.id, selector),
      recover: ({ errorId }) => parts.recover(errorId),
      seen() {
        if (!sentSeen && !wantsSeen) {
          wantsSeen = true;
          if (status === "rendered" && isComplete && !hasFailed) {
            wantsSeen = false;
            sentSeen = true;
            host.report(step, "step_seen");
          }
        }
      },
      setStepContainerTarget(place) {
        if (signal.aborted) {
          return;
        }
        ownRoot?.remove();
        ownRoot = host.replace(step.id, place);
        void parts.run("step.container_change");
      },
      snoozeExperience() {
        host.report(step, "experience_snoozed");
        whenFree(() => host.stop("dismissed"));
      },
      start() {
        if (!registered) {
          registered = true;
          shownAddress = location.href;
          host.register(step, hooks);
          void parts.begin();
        }
      },
      stop: (onStopped, reason) => {
        whenFree(() => {
          void parts.stop(onStopped, reason);
        });
      },
      targetResolved(details) {
        if (details.status !== "broken" && !targets.has(details.targetId)) {
          targets.add(details.targetId);
          host.report(step, "step_target_resolved", details);
        }
      },
    },
    destroy() {
      if (status === "destroyed") {
        return;
      }
      turn += 1;
      status = "destroyed";
      flushError();
      noteError({});
      parts.removeContent();
    },
    async fail(recovers = false) {
      turn += 1;
      const own = turn;
      status = "failed";
      parts.removeContent();
      try {
        await parts.run("step.error");
      } catch {
        parts.destroy();
        return;
      }
      if (isCurrent(own)) {
        errorsHandled = own;
        if (recovers) {
          parts.clearErrors();
          await parts.begin();
        } else if (wantsRecovery) {
          await parts.restart();
        }
      }
    },
    handleError(details: Fields) {
      if (status === "beginning") {
        noteError(details);
        void parts.fail();
      } else if (status === "rendered") {
        const [here, message] = [location.href, details.message];
        if (
          isRemoval(message) &&
          ownPattern &&
          nextPattern &&
          !matchesAnyAddress(ownPattern, here) &&
          matchesAnyAddress(nextPattern, here)
        ) {
          host.handOver();
          return;
        }
        noteError(details);
        if (!hasFailed) {
          hasFailed = true;
          if (isComplete) {
            void parts.fail();
          }
        }
      }
    },
    recover(errorId) {
      if (status !== "failed") {
        return;
      }
      recoveredError = errorId;
      wantsRecovery = true;
      if (errorsHandled === turn) {
        void parts.restart();
      }
    },
    removeContent() {
      if (holder) {
        parts.bindings.runHook("destroy", holder, step);
        holder.remove();
        holder = undefined;
      }
    },
    async render(own: number) {
      await parts.run("step.prerender");
      const target = container();
      if (!isCurrent(own) || !target) {
        return;
      }
      status = "rendered";
      isComplete = false;
      const next = holder?.nextSibling ?? null;
      parts.removeContent();
      holder = drawContent(step.id, prepared, isMarkup());
      makeAccessible(holder, step);
      parts.bindings.bindContent(holder, step);
      for (const [id, styles] of overrides) {
        applyStyles(
          holder.querySelector(`#${CSS.escape(id)}`) ?? undefined,
          styles
        );
      }
      if (next) {
        next.before(holder);
      } else {
        target.append(holder);
      }
      parts.bindings.runHook("insert", holder, step);
      await parts.run("step.postrender");
      if (!isCurrent(own)) {
        return;
      }
      isComplete = true;
      if (wantsSeen && !hasFailed) {
        wantsSeen = false;
        sentSeen = true;
        host.report(step, "step_seen");
      }
      host.started();
      if (hasFailed) {
        await parts.fail();
      }
    },
    /** Try the step again after an error. */
    async restart() {
      if (!pending) {
        host.report(
          step,
          "step_recovered",
          recoveredError === undefined ? {} : { errorId: recoveredError }
        );
      }
      parts.clearErrors();
      ownRoot?.remove();
      ownRoot = undefined;
      await parts.begin();
    },
    async run(name, only) {
      const list = [
        ...(host.hooks.get(name) ?? []),
        ...(hooks.get(name) ?? []),
      ].filter(({ trait }) => !only || only.has(trait.id));
      const traits = [...step.traits, ...experience.traits];
      for (const entry of list) {
        // After a refusal, traits only clean up.
        if (host.client.aborted && name !== "step.end") {
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- Traits prepare the step one after the other.
        await entry.run(parts.context(currentTrait(traits, entry.trait)));
      }
    },
    async stop(onStopped?: () => void, reason?: StopReason) {
      if (status === "ended") {
        onStopped?.();
        return;
      }
      if (status === "stopping") {
        return;
      }
      turn += 1;
      const wasIdle = status === "idle";
      status = "stopping";
      flushError();
      if (!wasIdle) {
        try {
          await parts.run("step.end");
        } catch {
          // A trait that cannot clean up must not keep the step on the page.
        }
      }
      parts.removeContent();
      ownRoot?.remove();
      ownRoot = undefined;
      if (
        sentSeen &&
        !["dismissed", "error", "navigation"].includes(String(reason))
      ) {
        host.report(step, "step_completed");
      }
      ended.abort();
      onStopped?.();
      setTimeout(() => {
        status = "ended";
        host.stopped(step, reason);
      }, 0);
    },
  };
  let binding = new AbortController();
  const bindPage = () => {
    binding.abort();
    binding = new AbortController();
    parts.bindings.bindPage(AbortSignal.any([signal, binding.signal]), step);
  };
  bindPage();

  return {
    control: parts.control,
    isEnded: () => status === "ended",
    /** The container has left the page. Draw the content again in a new one. */
    async redraw() {
      if (status === "rendered") {
        await parts.fail(true);
      }
    },
    step,
    stop: (reason?: StopReason) => parts.stop(undefined, reason),
    /** Take new data over. Only what differs runs again, without new reports. */
    async update(next: StepData, changes: StepUpdate) {
      const update = describeUpdate(step, next, changes);
      Object.assign(step, next);
      prepared = prepare();
      if (!update || ["ended", "stopping"].includes(status)) {
        return;
      }
      // A step that was not showing starts here, and a later start does nothing.
      registered = true;
      turn += 1;
      const own = turn;
      parts.clearErrors();
      bindPage();
      try {
        if (update.kind === "everything") {
          parts.removeContent();
          ownRoot?.remove();
          ownRoot = undefined;
          overrides.clear();
          await parts.run("step.end");
          hooks.clear();
          host.register(step, hooks);
          if (isCurrent(own)) {
            await parts.begin();
          }
          return;
        }
        if (update.kind === "traits") {
          await parts.run("step.end", update.only);
          await parts.run("step.prebegin", update.only);
          await parts.run("step.begin", update.only);
        }
        if (isCurrent(own)) {
          await parts.render(own);
        }
      } catch {
        if (isCurrent(own)) {
          parts.destroy();
        }
      }
    },
  };
};
export type StepRun = ReturnType<typeof createStep>;
