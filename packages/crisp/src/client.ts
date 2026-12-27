import { consentGate } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import { createApi } from "./commands.js";
import type { Commands } from "./commands.js";
import { createEvents } from "./events.js";
import type { CrispEvent, CrispHandler } from "./events.js";
import { checkOptions } from "./options.js";
import type { CrispOptions } from "./options.js";
import { startRuntime } from "./runtime.js";
import { clearCookies } from "./session-cookie.js";
import { clearStamps } from "./stamps.js";

const crawler =
  /bot|crawl|spider|slurp|headlesschrome|lighthouse|pagespeed|prerender/iu;
const supported = () =>
  !crawler.test(navigator.userAgent) && window.innerWidth >= 280;

interface LateGate {
  isActive?: () => boolean;
}

/** Start and stop runs with consent, and keep the page API stable between them. */
export const createEngine = (options: CrispOptions) => {
  checkOptions(options);
  const events = createEvents();
  let commands: Commands | undefined;
  let runtime: ReturnType<typeof startRuntime> | undefined;
  let run: AbortController | undefined;
  let idle = Promise.withResolvers<null>();
  const { api, drain } = createApi(
    events,
    () => commands,
    options.safeMode ?? false
  );
  const stop = () => {
    run?.abort();
    run = undefined;
    runtime = undefined;
    commands = undefined;
  };
  const late: LateGate = {};
  const start = () => {
    stop();
    if (!supported()) {
      idle.resolve(null);
      return;
    }
    const controller = new AbortController();
    run = controller;
    runtime = startRuntime(options, controller.signal, {
      events,
      onReady(ready) {
        commands = ready;
        options.onReady?.();
        drain();
        idle.resolve(null);
      },
      onReset() {
        stop();
        setTimeout(() => {
          if (late.isActive?.()) {
            start();
          }
        }, 0);
      },
    });
  };
  const gate = consentGate((signal) => {
    idle = Promise.withResolvers<null>();
    signal.addEventListener(
      "abort",
      () => {
        stop();
        idle.resolve(null);
      },
      { once: true }
    );
    start();
  });
  late.isActive = () => gate.active;
  gate.consent(options.consent ?? true);
  return {
    api,
    /** Withdrawal also deletes what earlier runs and visits stored. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        clearCookies(options);
        clearStamps();
      }
    },
    dispose() {
      gate.dispose();
      events.clear();
    },
    /** Resolves once the queued commands ran, or when nothing is running. */
    async flush() {
      if (gate.active) {
        await idle.promise;
      }
    },
    get sessionId() {
      return runtime?.sessionId;
    },
  };
};

/** A Crisp chat without page globals. */
export const createCrisp = (options: CrispOptions) => {
  const engine = createEngine(options);
  const { api } = engine;
  return {
    close: () => api.do("chat:close"),
    command: api,
    consent: engine.consent,
    dispose: engine.dispose,
    flush: engine.flush,
    hide: () => api.do("chat:hide"),
    /** Describe the visitor. Only the given details change. */
    identify(visitor: {
      avatar?: string;
      company?: { name: string } & Fields;
      email?: string;
      emailSignature?: string;
      nickname?: string;
      phone?: string;
    }) {
      const { avatar, company, email, nickname, phone } = visitor;
      if (email) {
        api.set("user:email", [email, visitor.emailSignature]);
      }
      if (phone) {
        api.set("user:phone", [phone]);
      }
      if (nickname) {
        api.set("user:nickname", [nickname]);
      }
      if (avatar) {
        api.set("user:avatar", [avatar]);
      }
      if (company) {
        const { name, ...details } = company;
        api.set("user:company", [name, details]);
      }
    },
    off: (name: CrispEvent) => api.off(name),
    on: (name: CrispEvent, handler: CrispHandler) => api.on(name, handler),
    open: () => api.do("chat:open"),
    reset: () => api.do("session:reset"),
    segment: (segments: readonly string[], overwrite = false) =>
      api.set("session:segments", [[...segments], overwrite]),
    send: (text: string) => api.do("message:send", ["text", text]),
    get sessionId() {
      return engine.sessionId;
    },
    setData: (data: Record<string, boolean | number | string>) =>
      api.set("session:data", [Object.entries(data)]),
    show: () => api.do("chat:show"),
    track(event: string, data?: Fields, color?: string) {
      const values: Value[] = [event, data ?? null, color ?? null];
      api.set("session:event", values);
    },
  };
};
