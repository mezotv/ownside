import { quietly } from "@ownside/core/async";
import { isCallable } from "@ownside/core/callable";
import { pendingWork } from "@ownside/core/client";
import { isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { startClient } from "./client.js";
import type { Client } from "./client.js";
import { addressOf, endpointsOf } from "./endpoints.js";
import type { ResetOptions } from "./engine.js";
import {
  AdaEmbedError,
  missingHandle,
  notControlled,
  notStarted,
} from "./errors.js";
import { createEvents } from "./events.js";
import type { AllCallback, EventCallback } from "./events.js";
import { HeadlessModeError } from "./headless-error.js";
import { publicMessage } from "./messages.js";
import { checkLocale, cleanFields, mergeSettings } from "./options.js";
import type { AdaOptions, MetaFields, StartSettings } from "./options.js";
import { limitOf } from "./state.js";
import { forgetStored } from "./stored.js";
import { announceWithdrawal, followWithdrawal } from "./tabs.js";

export interface Delegate {
  /** Change a text before it is sent, or return false to stop it. */
  beforeSend?: (message: {
    text: string;
  }) => Promise<{ text: string } | false> | { text: string } | false;
}
export interface PlaybookOptions {
  metaFields?: MetaFields | undefined;
  sensitiveMetaFields?: MetaFields | undefined;
}
type Extras = Pick<
  AdaOptions,
  "account" | "translations" | "verify" | "zendeskChat"
>;

const delegateTimeout = 5000;
const playbookId = /^[a-f\d]{24}$/iu;
interface Owner {
  current?: object | undefined;
}
const owner: Owner = {};

const settled = async (work: Promise<object>) => {
  await Promise.allSettled([work]);
};

/** Follow the work until the signal aborts, for example after a withdrawal of consent. */
const unlessAborted = async <Result>(
  signal: AbortSignal,
  work: Promise<Result> | Result
) => {
  const { promise, reject } = Promise.withResolvers<never>();
  const interrupt = () => reject(new AdaEmbedError("start_interrupted"));
  if (signal.aborted) {
    interrupt();
  }
  signal.addEventListener("abort", interrupt);
  try {
    return await Promise.race([promise, work]);
  } finally {
    signal.removeEventListener("abort", interrupt);
  }
};

const checkRunning = (signal: AbortSignal) => {
  if (signal.aborted) {
    throw new AdaEmbedError("start_interrupted");
  }
};

const askDelegate = async (
  { beforeSend }: Delegate,
  text: string,
  signal: AbortSignal
) => {
  if (!beforeSend) {
    return text;
  }
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => reject(new Error("DelegateTimeout")),
    delegateTimeout
  );
  try {
    const answer = await unlessAborted(
      signal,
      Promise.race([beforeSend({ text }), promise])
    );
    if (answer === false) {
      throw new Error("DelegateRejected");
    }
    return answer.text;
  } finally {
    clearTimeout(timer);
  }
};
const checkText = (text: string) => {
  if (!isText(text) || text.trim() === "") {
    throw new Error("sendMessage requires non-empty text");
  }
};

/** Pages without types can pass nothing at all. */
const areFields = (name: string, fields: MetaFields | null | undefined) => {
  if (!fields) {
    console.warn(`[Ada] ${name}() needs an object with fields. Ignored.`);
  }
  return Boolean(fields);
};

/** The interface that Ada documents as `window.adaEmbed`. */
export const createEmbed = (
  initial: StartSettings = {},
  extras: Extras & { consent?: boolean | undefined } = {}
) => {
  const events = createEvents();
  const { publish } = events;
  const work = pendingWork();
  let settings: StartSettings = mergeSettings(
    { ...window.adaSettings },
    initial
  );
  let granted = extras.consent ?? true;
  let client: Client | undefined;
  let controller: AbortController | undefined;
  let starting: Promise<void> | undefined;
  let delegate: Delegate | undefined;
  /** Started by the page, also while consent is missing. */
  let wanted = false;
  let disposed = false;
  let consented: (() => void) | undefined;
  let unfollow: (() => void) | undefined;
  const follow = () => {
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    unfollow ??= followWithdrawal(withdraw);
  };

  const release = () => {
    controller?.abort();
    controller = undefined;
    starting = undefined;
    client?.dispose();
    client = undefined;
    if (owner.current === events) {
      owner.current = undefined;
    }
  };

  const withClient = async <Result>(
    use: (current: Client) => Promise<Result> | Result
  ): Promise<Result> => {
    const attempt = controller;
    await starting;
    if (!client) {
      throw attempt && attempt !== controller
        ? new AdaEmbedError("start_interrupted")
        : notStarted();
    }
    return controller
      ? unlessAborted(controller.signal, use(client))
      : use(client);
  };
  const controlled = <Result>(
    use: (current: Client) => Promise<Result> | Result
  ) =>
    withClient((current) => {
      if (settings.enableProgrammaticControl !== true) {
        throw notControlled();
      }
      return use(current);
    });

  const run = async (signal: AbortSignal) => {
    const { handle, region } = addressOf(settings);
    endpointsOf(settings);
    publish("ada:embed_loaded");
    checkRunning(signal);
    settings.onAdaEmbedLoaded?.();
    checkRunning(signal);
    checkLocale(settings.locale);
    const callbacks = Object.entries(settings.eventCallbacks ?? {})
      .filter(([key]) => key !== "*")
      .map(([key, callback]) => events.subscribe(key, callback));
    signal.addEventListener("abort", () => {
      for (const id of callbacks) {
        events.unsubscribe(id);
      }
    });
    const analytics = settings.analyticsCallback;
    const ended = settings.conversationEndCallback;
    if (analytics) {
      callbacks.push(events.subscribe("ada:analytics", analytics));
    }
    if (ended) {
      callbacks.push(events.subscribe("ada:end_conversation", ended));
    }
    const started = await startClient(
      { ...settings, ...extras, cluster: region, handle },
      events,
      signal
    );
    if (signal.aborted) {
      started?.dispose();
      throw new AdaEmbedError("start_interrupted");
    }
    client = started;
    // A token works once, so a later start must not send it again.
    settings = { ...settings, identityToken: undefined };
    if (!started) {
      wanted = false;
      release();
    }
  };

  const embed = {
    close: () =>
      withClient(({ engine }) => {
        engine.hide();
      }),
    closeCampaign: () =>
      withClient(({ engine }) => {
        engine.proactive.close();
      }),
    /** @deprecated Use triggerProactive. */
    createProactive: (_body: string, _duration?: number, _id?: string) =>
      Promise.resolve(),
    deleteHistory: () => withClient(({ engine }) => engine.deleteHistory()),
    destroy: async () => {
      if (wanted) {
        await embed.stop();
      }
      events.clear();
      delegate = undefined;
    },
    /** @deprecated Conditions are checked for every page. */
    evaluateCampaignConditions: (_options?: Fields) => Promise.resolve(),
    getConversation: () =>
      controlled(({ engine: { state } }) => {
        const agent = state.live ? state.agents.at(-1) : undefined;
        // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
        return {
          id: state.conversation ?? null,
          handoff: {
            inLiveChat: state.live,
            ...(agent && {
              agent: {
                ...(agent.imageUrl && { avatarUrl: agent.imageUrl }),
                id: agent.id,
                name: agent.name,
              },
            }),
          },
        };
      }),
    getInfo: () => withClient(({ engine }) => engine.info),
    getMessages: () =>
      controlled(({ engine }) =>
        engine.context.transcript.all
          .filter(({ content }) => content.type !== "presence")
          .map((message) => publicMessage(message))
      ),
    getMetaFields: () => withClient(({ engine }) => engine.fields),
    /** Read what arrived while the page was in the background. */
    handleNotification: () =>
      withClient(async ({ engine }) => {
        if (engine.isVisible) {
          await engine.open();
        }
      }),
    isOpen: () =>
      withClient(
        ({ engine }) => !engine.isHeadless && engine.info.isDrawerOpen
      ),
    open: () => withClient(({ engine }) => engine.open()),
    requestNotifications: () =>
      withClient(({ engine }) => engine.notifications.request()),
    reset: (options: ResetOptions = {}) =>
      withClient(({ engine }) => engine.reset(options)),
    selectQuickReply: (messageId: string, index: number) =>
      controlled(async ({ engine }) => {
        if (!isText(messageId) || messageId.trim() === "") {
          throw new Error("selectQuickReply requires a non-empty messageId");
        }
        if (!Number.isInteger(index) || index < 0) {
          throw new Error(
            "selectQuickReply requires a non-negative integer index"
          );
        }
        await engine.selectReply(messageId, index);
      }),
    sendMessage: (text: string) => {
      const send = () =>
        controlled(async ({ engine }) => {
          checkText(text);
          const { signal } = engine.context.wire;
          const final = await askDelegate(delegate ?? {}, text.trim(), signal);
          checkText(final);
          await engine.engage();
          engine.skipGreeting();
          const { accepted, code, id } = await engine.sending.sendText(
            final,
            true
          );
          if (!accepted) {
            throw new Error(`sendMessage rejected by chat: ${code ?? ""}`);
          }
          return { id };
        });
      const sent = send();
      work.track(settled(sent));
      return sent;
    },
    setComposerText: (text: string) =>
      controlled(({ engine, setText }) => {
        if (engine.isHeadless) {
          throw new HeadlessModeError("setComposerText");
        }
        if (text.length > limitOf(engine.state)) {
          throw new Error("setComposerText rejected by chat: TOO_LONG");
        }
        setText(text);
      }),
    setDelegate(next: Delegate | null | undefined) {
      if (client && settings.enableProgrammaticControl !== true) {
        throw notControlled();
      }
      delegate = next ?? undefined;
    },
    setDeviceToken: (token: string) =>
      withClient(async ({ engine }) => {
        if (token.trim()) {
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          await engine.setSensitive({
            device_token: token,
            device_os: "WEB",
          });
        }
      }),
    setLanguage: (
      language: string,
      options: { locale?: string | undefined } = {}
    ) =>
      withClient(async ({ engine }) => {
        const locale = checkLocale(options.locale);
        if (locale) {
          engine.context.options.locale = locale;
        }
        await engine.setLanguage(language);
      }),
    setMetaFields: (fields: MetaFields) =>
      withClient(async ({ engine }) => {
        if (areFields("setMetaFields", fields)) {
          await engine.setFields(fields);
        }
      }),
    setPageUrl: (url: string) =>
      withClient(({ engine }) => {
        const parsed = URL.canParse(url) ? new URL(url) : undefined;
        if (!parsed || !/^https?:$/u.test(parsed.protocol)) {
          throw new TypeError("setPageUrl requires an absolute HTTP(S) URL.");
        }
        engine.setUrl(parsed.href);
      }),
    setSensitiveMetaFields: (fields: MetaFields) =>
      withClient(async ({ engine }) => {
        if (areFields("setSensitiveMetaFields", fields)) {
          await engine.setSensitive(fields);
        }
      }),
    setTestModeBanner: (label: string | null) =>
      withClient(({ setBanner }) => setBanner(label)),
    setTheme: (theme: "auto" | "dark" | "light") =>
      withClient(({ setTheme }) => setTheme(theme)),
    async start(given: StartSettings = {}) {
      if (disposed) {
        throw new AdaEmbedError("start_interrupted");
      }
      if (wanted) {
        throw new AdaEmbedError("start_already_active");
      }
      if (owner.current && owner.current !== events) {
        throw new AdaEmbedError("start_owner_conflict");
      }
      settings = mergeSettings(settings, given);
      if (!settings.handle?.trim()) {
        throw missingHandle();
      }
      wanted = true;
      owner.current = events;
      const attempt = new AbortController();
      controller = attempt;
      const begin = async () => {
        if (!granted) {
          // Calls can wait for consent, and a refusal in another tab ends that.
          follow();
          const { promise, reject, resolve } = Promise.withResolvers<null>();
          consented = () => resolve(null);
          attempt.signal.addEventListener("abort", () =>
            reject(new AdaEmbedError("start_interrupted"))
          );
          await promise;
        }
        try {
          await run(attempt.signal);
        } catch (error) {
          if (controller === attempt) {
            wanted = false;
            release();
          }
          throw error;
        }
      };
      starting = begin();
      await starting;
    },
    async stop() {
      if (!wanted) {
        throw notStarted();
      }
      wanted = false;
      delegate = undefined;
      release();
      await Promise.resolve();
    },
    /** Ada keeps structured interactions behind a switch of its own. */
    submitInteraction: (_input: Fields): Promise<never> =>
      controlled(() => {
        throw new Error("Interactions are not enabled");
      }),
    subscribeAll: (listener: AllCallback) =>
      Promise.resolve(events.subscribeAll(listener)),
    subscribeEvent: (key: string, listener: EventCallback) =>
      Promise.resolve(events.subscribe(key, listener)),
    toggle: () =>
      withClient(async ({ engine }) => {
        if (engine.isInline) {
          throw new Error("Cannot toggle when using parentElement.");
        }
        if (engine.state.opened) {
          engine.hide();
        } else {
          await engine.open();
        }
      }),
    trackEvent: (key: string, value?: number, meta: Fields = {}) =>
      withClient(({ engine }) => engine.track(key, value, meta)),
    triggerAnswer: (id: string) =>
      withClient(({ engine }) =>
        engine.triggerGreeting({ explicit: true, id })
      ),
    /** @deprecated Use triggerProactive. */
    triggerCampaign: (_key: string, _options?: Fields) => Promise.resolve(),
    triggerGreeting: (handle?: string) =>
      withClient(({ engine }) =>
        engine.triggerGreeting(handle ? { handle } : {})
      ),
    triggerPlaybook: (id: string, options: PlaybookOptions = {}) =>
      controlled(async ({ engine }) => {
        if (!playbookId.test(id)) {
          throw new Error("triggerPlaybook requires a valid Playbook ID");
        }
        const plain = cleanFields(options.metaFields);
        await engine.engage();
        engine.keepFields("plain", plain);
        try {
          await engine.sending.playbook(
            id,
            plain,
            cleanFields(options.sensitiveMetaFields)
          );
          engine.skipGreeting();
        } catch (error) {
          await engine.greet();
          throw error;
        }
      }),
    triggerProactive: (
      message:
        | string
        | { messageKey: string; params?: Record<string, string> | undefined },
      params?: Record<string, string>
    ) =>
      withClient(({ engine }) => {
        const given = isText(message)
          ? { messageKey: message, params }
          : message;
        engine.proactive.trigger(given.messageKey, given.params ?? params);
      }),
    unsubscribeEvent: (id: number) => {
      events.unsubscribe(id);
      return Promise.resolve();
    },
  };

  /** The visitor refused, here or in another tab. Calls that wait must not go out later. */
  const withdraw = () => {
    unfollow?.();
    unfollow = undefined;
    granted = false;
    consented = undefined;
    events.halt();
    release();
    settings = { ...settings, identityToken: undefined };
    forgetStored();
  };
  follow();

  return {
    /** Start or stop with the visitor's choice. A refusal also deletes what is stored. */
    consent(value: boolean) {
      if (!value) {
        withdraw();
        announceWithdrawal();
        return;
      }
      if (granted) {
        return;
      }
      granted = true;
      if (!disposed) {
        follow();
      }
      if (consented) {
        consented();
        consented = undefined;
      } else if (wanted) {
        wanted = false;
        quietly(embed.start());
      }
    },
    dispose() {
      disposed = true;
      wanted = false;
      unfollow?.();
      unfollow = undefined;
      release();
      events.halt();
      events.clear();
    },
    embed,
    /** Wait for messages that are on their way. */
    flush: () => work.settled(),
    isGranted: () => granted,
  };
};
export type AdaEmbed = ReturnType<typeof createEmbed>["embed"];

declare global {
  interface Window {
    adaSettings?: StartSettings | undefined;
  }
}
export const isMethod = (
  embed: AdaEmbed,
  name: string
): name is keyof AdaEmbed =>
  Object.hasOwn(embed, name) &&
  // SAFETY: the name is an own member, and the check below only looks at its kind.
  isCallable(embed[name as keyof AdaEmbed]);
