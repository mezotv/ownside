import { consentGate } from "@ownside/core/client";
import { copyValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createEngine } from "./engine.js";
import type { AppcuesOptions, Engine } from "./engine.js";
import type { ActionCallback, Trait } from "./experience-types.js";
import type { FlowMenuOptions } from "./flow-menu.js";
import type { Listener, ListenerContext } from "./hub.js";
import { forwardTo, integrationMethods } from "./integrations.js";
import { clearAll } from "./keys.js";

type Name = Fields | string | null;
interface Registration {
  context: ListenerContext | undefined;
  listener: Listener;
  name: string;
}
/** The methods of `window.Appcues`. */
export const createMethods = (current: () => Engine | undefined) => {
  // Listeners belong to the page, so they outlive a withdrawal of consent.
  let listeners: Registration[] = [];
  const extensions = {
    actions: new Map<string, ActionCallback>(),
    traits: new Map<string, Trait>(),
  };
  let menu: [string, FlowMenuOptions | undefined] | undefined;
  const on = (name: string, listener: Listener, context?: ListenerContext) => {
    listeners.push({ context, listener, name });
    current()?.hub.addListener(name, listener, context);
  };
  const off = (
    name: string,
    listener?: Listener,
    context?: ListenerContext
  ) => {
    listeners = listeners.filter(
      (entry) =>
        entry.name !== name ||
        (listener !== undefined &&
          (entry.listener !== listener || entry.context !== context))
    );
    current()?.hub.removeListener(name, listener, context);
  };
  /** The visitor's properties once they are known, or with `false` as they are now. */
  function user(wait: false): Fields;
  function user(wait?: true): Promise<Fields>;
  function user(wait = true) {
    const engine = current();
    return wait
      ? (engine?.user() ?? Promise.resolve({}))
      : copyValue(engine?.hub.state.user ?? {});
  }
  return {
    /** Hand over the listeners and the bell. Data about the visitor never waits. */
    connect(engine: Engine) {
      for (const { context, listener, name } of listeners) {
        engine.hub.addListener(name, listener, context);
      }
      if (menu) {
        engine.loadLaunchpad(...menu);
      }
    },
    extensions,
    methods: {
      anonymous: () => current()?.anonymous(),
      /** Take away the checklist that `show` asked for. */
      clearShow: () => current()?.clearShow(),
      content: () => current()?.content(),
      /** Appcues' own debugger is not part of this package, so this does nothing. */
      debug(_isOn = true) {
        // Kept for pages that call it.
      },
      /** Control one experience of the current builder. */
      experience: {
        pause: (id: string) => current()?.experience.pause(id),
        resume: (id: string) => current()?.experience.resume(id),
        /** Show an experience from its data. */
        show: (data: Fields) => current()?.experience.show(data),
      },
      /** Name the company or team of the visitor. */
      group(groupId?: Name, properties?: Fields) {
        current()?.group(groupId, properties);
      },
      identify(userId?: Name, properties?: Fields) {
        current()?.identify(userId, properties);
      },
      ...integrationMethods((name) =>
        on(
          "all",
          forwardTo(name, () => current()?.hub)
        )
      ),
      /** Add a bell with a list of flows to an element of the page. */
      loadLaunchpad(selector: string, options?: FlowMenuOptions) {
        menu = [selector, options];
        current()?.loadLaunchpad(selector, options);
      },
      /** Appcues' builder is not part of this package, so this does nothing. */
      async loadOpenBuilder() {
        // Kept for pages that call it.
      },
      off,
      on,
      once(name: string, listener: Listener, context?: ListenerContext) {
        const once = (...values: never[]) => {
          off(name, once, context);
          return listener.call(context, ...values);
        };
        on(name, once, context);
      },
      page: (name?: Name, properties?: Fields) =>
        current()?.page(name, properties),
      /** Add an action that experiences can run by this name. */
      registerAction(name: string, action: ActionCallback) {
        extensions.actions.set(name, action);
      },
      /** Add a trait that experiences can use by this name. */
      registerTrait(name: string, trait: Trait) {
        extensions.traits.set(name, trait);
      },
      reset: () => current()?.reset(),
      settings: () => current()?.settings(),
      /** Show a flow, a checklist or an experience by its ID. */
      show(contentId: string) {
        void current()?.show(contentId);
      },
      /** The same as `page()`. */
      start: () => current()?.page(),
      track: (name: string, properties?: Fields) =>
        current()?.track(name, properties),
      user,
    },
  };
};
export type AppcuesMethods = ReturnType<typeof createMethods>["methods"];

export interface AppcuesClient extends AppcuesMethods {
  /** Allow or stop everything. `false` also deletes what earlier visits stored. */
  consent: (granted: boolean) => void;
  dispose: () => void;
}

export const createAppcues = (options: AppcuesOptions): AppcuesClient => {
  let engine: Engine | undefined;
  const { connect, extensions, methods } = createMethods(() => engine);
  const gate = consentGate((signal) => {
    const started = createEngine(signal, options, extensions);
    engine = started;
    started.start();
    connect(started);
    // Code of the page can withdraw consent while the client starts.
    if (!signal.aborted) {
      options.onReady?.();
    }
  });
  const consent = (granted: boolean) => {
    gate.consent(granted);
    // A visitor can also decline after the client has been disposed.
    if (!granted) {
      engine = undefined;
      clearAll();
    }
  };
  // Starting without consent deletes nothing: the visitor may not have answered yet.
  if (options.consent !== false) {
    consent(true);
  }
  return {
    ...methods,
    consent,
    dispose() {
      engine = undefined;
      gate.dispose();
    },
  };
};
