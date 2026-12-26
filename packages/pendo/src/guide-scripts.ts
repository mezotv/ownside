import { isCallable } from "@ownside/core/callable";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import type { GuideHandle, GuideHandles, StepHandle } from "./guide-handles.js";
import type { Step } from "./guide-types.js";
import type { PageEvents } from "./page-events.js";
import type { PendoGlobal } from "./public-api.js";
import { defaultLifetime } from "./store.js";
import type { StepTopics } from "./topics.js";

/** What happened to a step. `cancel = true` stops the events that start with `before`. */
export interface GuideScriptEvent {
  cancel?: boolean;
  /** Why the step went away: how the visitor ended it, or `hidden`. */
  reason?: string;
  step: StepHandle;
  type: string;
}
type ScriptListener = (event: GuideScriptEvent) => void;
/** The `this` of a script. What it stores has the names that Pendo uses. */
export interface GuideScriptContext {
  clear: (name: string) => void;
  clearByGuide: (name: string) => void;
  on: (name: string, listener: ScriptListener) => void;
  read: (name: string) => string | null;
  readByGuide: (name: string) => string | null;
  step: StepHandle;
  write: (name: string, value: string, lifetime?: number) => void;
  writeByGuide: (name: string, value: string, lifetime?: number) => void;
}
type ScriptHook = (this: GuideScriptContext, event: GuideScriptEvent) => void;
/** What scripts know as `pendo`: the global object, or the client of the page. */
export type PendoPage = PendoGlobal | { readonly events: PageEvents["api"] };
/** Code of the page that runs with guides: the `guides.globalScripts` option. */
export interface GuideScript {
  advanced?: ScriptHook;
  beforeAdvance?: ScriptHook;
  beforeDismiss?: ScriptHook;
  beforeMount?: (event: GuideScriptEvent) => void;
  beforePrevious?: ScriptHook;
  beforeSnooze?: ScriptHook;
  beforeUnmount?: ScriptHook;
  beforeUpdate?: ScriptHook;
  dismissed?: ScriptHook;
  hidden?: ScriptHook;
  /** Run only for guides or steps with a matching name. */
  regex?: RegExp;
  /** Runs when a step has appeared. */
  script?: (
    this: GuideScriptContext,
    step: StepHandle,
    guide: GuideHandle,
    pendo: PendoPage | undefined
  ) => void;
  snoozed?: ScriptHook;
  /** Decide for which steps the script runs. */
  test?: (
    step: StepHandle,
    guide: GuideHandle,
    pendo: PendoPage | undefined
  ) => boolean;
  unmounted?: ScriptHook;
  updated?: ScriptHook;
}

const deciding = [
  "beforeMount",
  "beforeAdvance",
  "beforePrevious",
  "beforeDismiss",
  "beforeSnooze",
] as const satisfies (keyof StepTopics)[];
const plain = ["beforeUnmount", "beforeUpdate", "updated"] as const;
/** The hooks that follow a step after its script ran. */
const hooks = [
  "beforeAdvance",
  "beforePrevious",
  "beforeDismiss",
  "beforeSnooze",
  ...plain,
  "unmounted",
  "advanced",
  "dismissed",
  "snoozed",
  "hidden",
] as const;
const known: string[] = ["beforeMount", ...hooks];

const isUsable = (script: GuideScript) =>
  (isCallable(script.script) ||
    known.some((name) => Object.hasOwn(script, name))) &&
  (!script.test || isCallable(script.test)) &&
  (!script.regex || script.regex instanceof RegExp);

const endOf = ({ progress }: Step) =>
  !progress.seenState || progress.seenState === "active"
    ? "hidden"
    : progress.seenState;

interface GuideScriptsOptions {
  context: Context;
  handles: GuideHandles;
  /** The object that scripts get as `pendo`. */
  page: (() => PendoPage | undefined) | undefined;
  scripts: GuideScript[];
}
/** Run the scripts of the page for the steps that they are meant for. */
export const runGuideScripts = ({
  context: { hub, report, store },
  handles,
  page,
  scripts,
}: GuideScriptsOptions) => {
  const usable = scripts.filter((script) => {
    const accepted = isUsable(script);
    if (!accepted) {
      report(
        "Expected a guide script with a function, and a pattern as `regex`"
      );
    }
    return accepted;
  });
  if (usable.length === 0) {
    return;
  }
  const running = new Map<Step, { listener: ScriptListener; name: string }[]>();
  const attempt = <Result>(
    step: Step,
    fallback: Result,
    task: () => Result
  ) => {
    try {
      return task();
    } catch (error) {
      report(
        `A script failed for step "${step.id}" of the guide "${step.guide.id}"`,
        errorOf(error)
      );
      return fallback;
    }
  };
  const scriptsFor = (step: Step) =>
    usable.filter(({ regex, test }) => {
      if (test) {
        return attempt(step, false, () =>
          test(handles.step(step), handles.guide(step.guide), page?.())
        );
      }
      return (
        !regex ||
        regex.test(step.guide.name) ||
        regex.test(String(step.data.name))
      );
    });
  const notify = (step: Step, event: GuideScriptEvent, hook = event.type) => {
    for (const { listener, name } of running.get(step) ?? []) {
      if (name === hook) {
        attempt(step, undefined, () => listener(event));
        if (event.cancel && deciding.some((item) => item === name)) {
          return;
        }
      }
    }
  };
  const write = (name: string, value: string, lifetime = defaultLifetime) =>
    store.write(name, value, { lifetime });
  const contextFor = (step: Step): GuideScriptContext => {
    const own = (name: string) => `${name}:${step.guide.id}`;
    return {
      clear: (name) => store.clear(name),
      clearByGuide: (name) => store.clear(own(name)),
      on(name, listener) {
        if (known.includes(name)) {
          running.set(step, [...(running.get(step) ?? []), { listener, name }]);
        } else {
          report(`Pendo has no event "${name}" for guide scripts`);
        }
      },
      read: (name) => store.read(name) ?? null,
      readByGuide: (name) => store.read(own(name)) ?? null,
      step: handles.step(step),
      write,
      writeByGuide: (name, value, lifetime) =>
        write(own(name), value, lifetime),
    };
  };
  const run = (step: Step) => {
    for (const item of scriptsFor(step)) {
      const context = contextFor(step);
      for (const name of hooks) {
        const hook = item[name];
        if (isCallable(hook)) {
          context.on(name, (event) => hook.call(context, event));
        }
      }
      attempt(step, undefined, () =>
        item.script?.call(
          context,
          handles.step(step),
          handles.guide(step.guide),
          page?.()
        )
      );
    }
  };
  const eventOf = (step: Step, type: string): GuideScriptEvent => ({
    step: handles.step(step),
    type,
  });
  for (const name of deciding) {
    hub.on(name, (step) => {
      const event = eventOf(step, name);
      notify(step, event);
      if (name === "beforeMount") {
        for (const { beforeMount } of scriptsFor(step)) {
          if (beforeMount && !event.cancel) {
            event.cancel = !attempt(step, false, () => {
              beforeMount(event);
              return !event.cancel;
            });
          }
        }
      }
      return !event.cancel;
    });
  }
  for (const name of plain) {
    hub.on(name, (step) => {
      notify(step, {
        ...eventOf(step, name),
        ...(name === "beforeUnmount" && { reason: endOf(step) }),
      });
    });
  }
  hub.on("mounted", run);
  hub.on("unmounted", (step) => {
    const reason = endOf(step);
    const event = { ...eventOf(step, "unmounted"), reason };
    notify(step, event, reason);
    notify(step, event);
    running.delete(step);
  });
};
