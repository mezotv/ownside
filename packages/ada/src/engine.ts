import { pause, quietly } from "@ownside/core/async";
import { randomId } from "@ownside/core/crypto";
import { compact, fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import type { Account } from "./account.js";
import { readService } from "./account.js";
import { watchConnectivity } from "./connectivity.js";
import type { Endpoints } from "./endpoints.js";
import type { Publish } from "./events.js";
import { createExtras } from "./extras.js";
import { flagIn, unwrap } from "./fields.js";
import { createFiles } from "./files.js";
import { createHandoff } from "./handoff.js";
import type { ZendeskBridge } from "./handoff.js";
import { createHistory } from "./history.js";
import { createIncoming, customEventData } from "./incoming.js";
import type { Labels } from "./labels.js";
import { createLinks } from "./links.js";
import { createLiveEvents } from "./live-events.js";
import { createNotifications } from "./notifications.js";
import { cleanFields, persistsAcrossWindows } from "./options.js";
import type { AdaOptions, MetaFields } from "./options.js";
import { createProactive } from "./proactive.js";
import type { Bubble } from "./proactive.js";
import { createRatings } from "./ratings.js";
import { createResume } from "./resume.js";
import { persist, settingsPlan } from "./retries.js";
import { createSending } from "./sending.js";
import { createSession } from "./session.js";
import { createSocket } from "./socket.js";
import type { Socket } from "./socket.js";
import { createSound } from "./sound.js";
import {
  clearConversation,
  createState,
  isAnswered,
  needsReply,
} from "./state.js";
import type { ChatState, Context } from "./state.js";
import { createTranscript } from "./transcript.js";
import { isInCall } from "./voice-state.js";
import { createVoice } from "./voice.js";
import { createWire } from "./wire.js";
import type { Wire } from "./wire.js";
import { createZendeskAuth } from "./zendesk-auth.js";

export interface ResetOptions {
  greeting?: string | undefined;
  greetingResponseId?: string | undefined;
  identityToken?: string | undefined;
  language?: string | undefined;
  metaFields?: MetaFields | undefined;
  resetChatHistory?: boolean | undefined;
  skipGreeting?: boolean | undefined;
  sensitiveMetaFields?: MetaFields | undefined;
}
interface Greeting {
  explicit?: boolean | undefined;
  handle?: string | undefined;
  id?: string | undefined;
}
export interface EngineOptions {
  account: Account;
  endpoints: Endpoints;
  /** Whether the page listens to exactly this event. */
  hears: (eventKey: string) => boolean;
  labels: Labels;
  options: AdaOptions;
  publish: Publish;
  /** Tell the page that the chat starts again for another visitor. */
  restarted: () => void;
  /** False when this visitor is not part of the rollout. */
  rolledOut: boolean;
  zendesk?:
    | ((context: Context, onTranscript: () => void) => ZendeskBridge)
    | undefined;
}

const connectTimeout = 10_000;
/** Milliseconds before the whole start is tried once more. */
const startPause = 1500;
const startTimeouts = { fallback: 30_000, hidden: 15_000, shown: 5000 };
const timeoutEvent = "ada:chat_frame_timeout";
const patience = { down: 120_000, slow: 60_000 };
const retries = [5000, 10_000, 20_000, 40_000, 60_000];

/** Run one started chat. The view reads its state and calls its methods. */
interface Late {
  socket?: Socket | undefined;
  wire?: Wire;
}
interface Hooks {
  finish?: (() => void) | undefined;
  open?: (() => void) | undefined;
  restart?: (() => void) | undefined;
}
const refuse = (code: string) => {
  throw new Error(`selectQuickReply rejected by chat: ${code}`);
};

export const createEngine = (setup: EngineOptions) => {
  const { account, endpoints, hears, labels, options, rolledOut } = setup;
  const scope = createScope();
  const controller = new AbortController();
  scope.add(() => controller.abort());
  const state: ChatState = createState();
  const listeners = new Set<() => void>();
  let isScheduled = false;
  /** Several changes in a row lead to one update of the view. */
  const changed = () => {
    if (isScheduled || !scope.active) {
      return;
    }
    isScheduled = true;
    queueMicrotask(() => {
      isScheduled = false;
      if (scope.active) {
        for (const listener of listeners) {
          listener();
        }
      }
    });
  };
  const publish: Publish = (key, data) => {
    if (scope.active) {
      setup.publish(key, data);
    }
  };

  const isInline = options.parentElement !== undefined;
  const isHeadless = options.headless === true;
  const isPrivate =
    options.privateMode === true || account.persistence === "private";
  const page = { url: location.href };
  const baseFields = cleanFields(options.metaFields);
  const fields: Context["fields"] = { plain: {}, sensitive: {} };
  /** The fields of the page without the ones that the chat adds. They stay after a reset. */
  let own: MetaFields = {};
  const startFields = (plain: MetaFields, sensitive: MetaFields) => {
    own = { ...plain };
    fields.plain = {
      ...plain,
      initialURL: page.url,
      introShown: fields.plain.introShown ?? false,
    };
    if (options.testMode) {
      fields.plain.test_user = 1;
    }
    fields.sensitive = { ...sensitive };
  };
  startFields(baseFields, cleanFields(options.sensitiveMetaFields));

  // The parts below need each other, so the first ones reach the others through this.
  const late: Late = {};
  const session = createSession({
    call: async (path, call) =>
      (await late.wire?.call(path, call)) ?? {
        body: null,
        ok: false,
        status: 0,
      },
    handle: account.handle,
    lifetime: account.timeToExpiry,
    onRenew: (token) => late.socket?.refresh(token),
    persistence: isPrivate ? "private" : account.persistence,
    signal: controller.signal,
  });
  const connection = {
    renew: () => session.renew(),
    session: () => session.current,
    signal: controller.signal,
  };
  const { verify } = options;
  const wire = createWire({
    ...connection,
    base: endpoints.base,
    verify:
      verify &&
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      (async () => (context.service.turnstileKey ? await verify() : "")),
  });
  const service = createWire({ ...connection, base: endpoints.service });
  late.wire = wire;

  const context: Context = {
    account,
    changed,
    fields,
    labels,
    options,
    page,
    publish,
    scope,
    service: readService(null),
    session,
    state,
    surveys: {},
    thread: { id: randomId() },
    transcript: createTranscript(),
    wire,
  };
  const { surveys, transcript } = context;
  const sound = createSound();
  scope.add(() => sound.dispose());
  let hasStarted = false;
  let hasClosed = false;
  let greeted = options.skipGreeting === true;
  /** A reset kept the conversation. */
  let hasKept = false;
  let campaign: { engaged: boolean; key: string; opened: boolean } | undefined;
  let activation: Promise<void> | undefined;
  let acknowledged: string | undefined;
  let announced: string | undefined;
  let { identityToken } = options;
  let wait = createScope();
  scope.add(() => wait.dispose());

  const countUnread = (count: number) => {
    if (state.unread !== count) {
      state.unread = count;
      publish("ada:unread:change", { count });
    }
  };
  const isShowing = () => state.opened || isInline;
  const isSeen = () => isShowing() || isHeadless;
  const clearUnread = () => {
    countUnread(0);
    state.dot = false;
    const token = session.current?.token;
    if (token && acknowledged !== token) {
      acknowledged = token;
      wire.call(
        `chatters/${encodeURIComponent(token)}/live_chat_unread_amount`,
        { method: "DELETE", query: { ada_request_origin: "messaging" } }
      );
    }
  };

  const stopWaiting = () => {
    wait.dispose();
    wait = createScope();
    if (state.outage !== "none") {
      state.outage = "none";
      changed();
    }
  };
  /** Check the service again after a while when no answer comes. */
  const watch = () => {
    stopWaiting();
    const again = (attempt: number) => {
      const delay = retries[Math.min(attempt, retries.length - 1)] ?? 0;
      wait.timeout(async () => {
        const answer = await wire.call("client-config/");
        if (answer.ok && late.socket?.state === "connected") {
          stopWaiting();
          state.toast = { key: "CHAT_SERVICE_RESTORED" };
          changed();
        } else {
          again(attempt + 1);
        }
      }, delay);
    };
    wait.timeout(() => {
      state.outage = "slow";
      changed();
      wait.timeout(() => {
        state.outage = "down";
        changed();
        again(0);
      }, patience.down);
    }, patience.slow);
  };

  const liveEvents = createLiveEvents(context);
  const handoff = createHandoff(
    context,
    setup.zendesk?.(context, liveEvents.transcriptSent)
  );
  const sending = createSending(context, {
    engaged() {
      if (campaign && !campaign.engaged) {
        campaign.engaged = true;
        publish("ada:campaigns:engaged", { campaignKey: campaign.key });
      }
    },
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    interrupt: () => voice.interrupt(),
    relay: (text) => handoff.sendText(text),
    settleTyping: () => handoff.stopTyping(),
    slow() {
      if (!state.live && !state.pending) {
        watch();
      }
    },
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    turn: () => voice.settled(),
  });

  const zendeskAuth = createZendeskAuth(context);
  watchConnectivity(context, endpoints.base);

  const resume = createResume(context.account.handle, {
    enabled: persistsAcrossWindows(options) && !isInline && !isHeadless,
    state,
  });
  const hooks: Hooks = {};
  const notifications = createNotifications(context, () => hooks.open?.());
  const ratings = createRatings(context, {
    finished: () => hooks.finish?.(),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    stopWaiting: () => incoming.stopWaiting(),
  });
  const custom = async (data: Fields) => {
    const answer = await wire.call("chatters/js-event-data/");
    const source = fieldsOf(data.event_data);
    const details = answer.ok
      ? customEventData(data, fieldsOf(answer.body))
      : source;
    const name = textOf(source.event_name) ?? textOf(data.event_name) ?? "";
    for (const key of [name, "*"]) {
      if (!scope.active) {
        return;
      }
      const listener = options.eventCallbacks?.[key];
      // SAFETY: the account decides what its own events carry.
      listener?.(details as never, { eventKey: name });
    }
  };
  const incoming = createIncoming(context, {
    customEvent: (data) => custom(data),
    echoed: (message) => sending.echoed(message),
    expired: () => hooks.restart?.(),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    fileRequested: (data) => files.requested(data),
    invited: (message) => ratings.invite(message),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    language: (language) => useLanguage(language),
    loadSurvey: (target) => ratings.load(target),
    notify(message) {
      notifications.show(message);
      if (message.content.type === "presence") {
        return;
      }
      if (!isSeen()) {
        countUnread(state.unread + 1);
      }
      if (state.sound && !isHeadless && !isInCall(state.voice)) {
        sound.play();
      }
    },
    replied: stopWaiting,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    resync: () => history.sync(),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    voiceEnded: (data) => voice.ended(data),
    zendesk: (event, data) => handoff.zendesk(event, data),
  });
  const history = createHistory(context, incoming);
  const files = createFiles(context, sending, handoff.sendFile);
  const links = createLinks(context, endpoints);
  const voice = createVoice(context, {
    isAsked: () => needsReply(context),
    isHeadless,
    async refresh() {
      const answer = await service.call("client-config/");
      if (answer.ok) {
        context.service = readService(answer.body);
        changed();
      }
    },
    resend(text) {
      sending.send({ body: text, quickReply: true, type: "text" });
    },
    sound,
  });

  const useLanguage = async (language: string) => {
    await labels.use(language);
    session.update({ language: labels.language });
    changed();
  };

  const socket = createSocket({
    handle: account.handle,
    onDelta: (delta) => incoming.delta(delta),
    onEvent: (event, data) => incoming.event(event, data),
    onResync: () => history.sync(),
    onState(next) {
      state.connection = next;
      publish("ada:connection:change", { state: next });
      changed();
    },
    renew: () => session.renew(),
    token: () => session.current?.messagingToken,
    get url() {
      return context.service.socket ?? endpoints.socket;
    },
  });
  late.socket = socket;
  scope.add(() => socket.close());

  const connect = async () => {
    // Work that was on its way must not open a connection that nobody closes.
    if (!scope.active) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    const stop = scope.timeout(() => resolve(null), connectTimeout);
    const listener = () => {
      if (socket.state === "connected") {
        resolve(null);
      }
    };
    listeners.add(listener);
    socket.connect();
    await promise;
    listeners.delete(listener);
    stop();
  };

  const patch = (json: Fields) =>
    wire.call("chatters/data_storage/", { json, method: "PATCH" });
  const readVisitor = (visitor: Fields) => {
    state.sound = flagIn(visitor, "playAlertChime") ?? state.sound;
    const login = fieldsOf(visitor.saml);
    const url = textOf(login.url);
    state.login = login.locked === true && url ? url : undefined;
  };
  /** Exchange the identity token of the page. The visitor stays anonymous if that fails. */
  const identify = async (token: string) => {
    const known = await session.identify(token);
    if (known) {
      return true;
    }
    publish("ada:identity_token:error", {
      reason: session.failure ?? "identity_token_exchange_failed",
    });
    if (session.failure === "identity_token_expired") {
      publish("ada:identity_token:expired", {});
    }
    return false;
  };

  const begin = async () => {
    if (rolledOut) {
      publish("ada.activation.started");
    }
    const settings = await persist(() => service.call("client-config/"), {
      ...settingsPlan,
      signal: controller.signal,
    });
    context.service = readService(settings.body);
    if (!scope.active || !rolledOut) {
      return;
    }
    const token = identityToken;
    identityToken = undefined;
    session.expire();
    let isKnown = session.current !== undefined;
    if (token) {
      session.clear();
      isKnown = await identify(token);
      // The page must not make another token after a refusal.
      if (!scope.active) {
        return;
      }
    }
    if (isKnown) {
      await zendeskAuth.authenticate();
      await patch({
        meta_variables: {
          ...fields.plain,
          language: labels.language,
        },
      });
      const [found] = await Promise.all([history.find(), ratings.load("bot")]);
      readVisitor(found.visitor);
      const language = textOf(found.visitor.language);
      if (language && !options.language) {
        await useLanguage(language);
      }
    } else {
      const created = await session.create({
        fields: { ...fields.plain },
        language: options.language ? labels.language : undefined,
        sensitive: fields.sensitive,
        zendeskToken: await zendeskAuth.token(),
      });
      if (!created) {
        throw new Error("The chat session could not be created.");
      }
      const results = fieldsOf(session.visitor.zendesk_chatter_auth_results);
      zendeskAuth.created(numberOf(results.expire_in));
      readVisitor(session.visitor);
      await ratings.load("bot");
    }
    if (!scope.active) {
      return;
    }
    const current = session.current?.token;
    if (current && announced !== current) {
      announced = current;
      publish("ada:chatter_token", current);
      if (scope.active) {
        options.chatterTokenCallback?.(current);
      }
    }
    publish("ada.activation.prepared", {});
    if (state.opened || isInline) {
      clearUnread();
    }
    await connect();
    publish("ada.activation.complete", {});
  };

  /** Tell the page when the start takes long, and show a way to try again. */
  const watchStart = () => {
    const timeoutMs =
      isInline || isHeadless ? startTimeouts.hidden : startTimeouts.shown;
    const message = `Chat activation exceeded ${timeoutMs}ms`;
    const stops = [
      scope.timeout(() => {
        const type = "chat.activation.timeout";
        window.dispatchEvent(
          new CustomEvent("ada:error", { detail: { message, timeoutMs, type } })
        );
        const data = { message, phase: "activation", timeoutMs };
        publish(timeoutEvent, data);
        if (scope.active) {
          options.chatFrameTimeoutCallback?.(data, { eventKey: timeoutEvent });
        }
      }, timeoutMs),
      scope.timeout(() => {
        if (options.showFallbackOnTimeout !== false && !hears(timeoutEvent)) {
          state.activating = false;
          state.unavailable = true;
          activation = undefined;
          changed();
        }
      }, startTimeouts.fallback),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  };
  let attempts = 0;
  /** A short problem of the service should not end the start. A known visitor comes back alone. */
  const beginTwice = async () => {
    const isKnown = identityToken !== undefined;
    try {
      await begin();
    } catch (error) {
      if (isKnown || !session.canPass || navigator.onLine === false) {
        throw error;
      }
      await pause(controller.signal, startPause);
      await begin();
    }
  };
  const activate = () => {
    const run = async () => {
      hasStarted = true;
      const stopWatching = watchStart();
      state.activating = true;
      changed();
      try {
        await beginTwice();
        attempts = 0;
        state.unavailable = false;
      } catch (error) {
        attempts += 1;
        activation = undefined;
        state.unavailable = true;
        publish("ada.activation.error", {
          attempt: attempts,
          error: error instanceof Error ? error.message : String(error),
        });
        publish("ada.activation.outage", {});
        throw error;
      } finally {
        stopWatching();
        state.activating = false;
        changed();
      }
    };
    activation ??= run();
    return activation;
  };

  const canGreet = () =>
    !greeted && transcript.all.length === 0 && session.current !== undefined;
  const sendGreeting = async (greeting: Greeting = {}) => {
    greeted = true;
    const id = greeting.id ?? (greeting.handle ? undefined : options.greeting);
    await sending.greet({
      explicit: greeting.explicit ?? (id !== undefined && !greeting.id),
      handle: greeting.handle,
      id,
    });
  };
  const greet = async (greeting: Greeting = {}) => {
    if (canGreet()) {
      await sendGreeting(greeting);
    }
  };
  const checkMissed = async () => {
    const token = session.current?.token;
    if (!token || isPrivate || options.identityToken) {
      return;
    }
    const answer = await wire.call(
      `chatters/${encodeURIComponent(token)}/notification_status`,
      { query: { ada_request_origin: "messaging" } }
    );
    const status = unwrap(answer.body);
    if (!answer.ok) {
      return;
    }
    state.dot = (numberOf(status.unread_amount) ?? 0) > 0 && !state.opened;
    changed();
    if (status.is_live_state === true) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      await (resume.wasOpen() ? open() : quietly(activate()));
    }
  };

  const announceToggle = (isOpen: boolean) => {
    publish("ada:toggle", isOpen);
    if (scope.active) {
      options.toggleCallback?.(isOpen);
    }
  };
  const show = () => {
    if (state.opened) {
      return false;
    }
    state.opened = true;
    changed();
    announceToggle(true);
    if (!scope.active) {
      return false;
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    proactive.close();
    if (campaign && !campaign.opened) {
      campaign.opened = true;
      publish("ada:campaigns:opened", { campaignKey: campaign.key });
    }
    acknowledged = undefined;
    if (!activation) {
      session.expire();
    }
    if (activation || session.current) {
      clearUnread();
    }
    return true;
  };
  const hide = () => {
    if (!state.opened || isInline) {
      return;
    }
    state.opened = false;
    hasClosed = true;
    changed();
    announceToggle(false);
  };
  const isVisible = rolledOut && !isHeadless && !isInline;
  const proactive = createProactive(context, {
    hasStarted: () => hasStarted,
    visible: isVisible,
  });

  const open = async (greeting?: Greeting) => {
    if (isHeadless) {
      return;
    }
    if (isInline) {
      state.opened = true;
    } else if (rolledOut) {
      show();
    }
    const work = async () => {
      await activate();
      await greet(greeting);
    };
    // The page only waits for the drawer. The chat reports its own problems.
    quietly(work());
    await Promise.resolve();
  };
  hooks.open = () => open();
  hooks.finish = () => hide();

  /** Make sure that a message can be sent. */
  const engage = async () => {
    if (rolledOut && !isHeadless && !isInline) {
      show();
    }
    const id = session.current?.token;
    const isNew = activation === undefined;
    await activate();
    if (isNew && !state.opened && !isInline) {
      await checkMissed();
    }
    if (id !== undefined && session.current === undefined) {
      throw new Error(
        "sendMessage cancelled: the session changed before it could be sent"
      );
    }
  };

  const forget = () => {
    zendeskAuth.clear();
    voice.end("conversation");
    transcript.clear();
    sending.clear();
    files.clear();
    handoff.clear();
    incoming.reset();
    stopWaiting();
    const { sound: hasSound } = state;
    clearConversation(state);
    state.sound = hasSound;
    context.thread.id = randomId();
    context.thread.left = undefined;
    greeted = options.skipGreeting === true;
    campaign = undefined;
    surveys.agent = undefined;
    surveys.bot = undefined;
  };
  /** Keep fields of the page for this session and the ones after a reset. */
  const keepFields = (kind: "plain" | "sensitive", clean: MetaFields) => {
    Object.assign(fields[kind], clean);
    if (kind === "plain") {
      Object.assign(own, clean);
    }
  };
  const changeFields = async (
    kind: "plain" | "sensitive",
    next: MetaFields
  ) => {
    const clean = cleanFields(next);
    if (Object.keys(clean).length === 0) {
      return;
    }
    keepFields(kind, clean);
    if (kind === "plain") {
      proactive.reconsider();
    }
    if (session.current && activation) {
      const name =
        kind === "plain" ? "meta_variables" : "sensitive_meta_variables";
      await patch({ [name]: clean });
    }
  };

  const restart = async (given: ResetOptions = {}) => {
    const isActive = activation !== undefined || session.current !== undefined;
    voice.end("conversation");
    if (isActive) {
      if (hasKept) {
        // The original reads the survey again here, for the visitor who leaves.
        surveys.bot = undefined;
        quietly(ratings.load("bot"));
      }
      await quietly(wire.call("auth/tokens/reset", { method: "POST" }));
      if (!scope.active) {
        return;
      }
    }
    const isOther = given.identityToken !== undefined;
    socket.close(isOther);
    activation = undefined;
    hasKept = false;
    const device = {
      device_os: fields.sensitive.device_os,
      device_token: fields.sensitive.device_token,
    };
    forget();
    session.clear();
    hasStarted = false;
    ({ identityToken } = given);
    const mayChange = options.allowMetaFieldsInReset !== false;
    const sensitive = mayChange ? cleanFields(given.sensitiveMetaFields) : {};
    if (device.device_token) {
      sensitive.device_os = device.device_os ?? null;
      sensitive.device_token = device.device_token;
    }
    let plain = given.metaFields ? cleanFields(given.metaFields) : own;
    if (!mayChange) {
      plain = baseFields;
    } else if (given.identityToken && !given.metaFields) {
      // The fields describe the visitor from before.
      plain = {};
    }
    startFields(plain, sensitive);
    greeted ||= given.skipGreeting === true;
    changed();
    if (isOther) {
      acknowledged = undefined;
      announced = undefined;
      setup.restarted();
    }
    if (scope.active && isShowing()) {
      await activate();
      await greet(
        given.greetingResponseId || given.greeting
          ? {
              explicit: true,
              id: given.greetingResponseId ?? given.greeting,
            }
          : {}
      );
    }
  };
  hooks.restart = () => quietly(restart());

  const reset = async (given: ResetOptions = {}) => {
    if (given.language) {
      await useLanguage(given.language);
    }
    if (given.resetChatHistory !== false || given.identityToken) {
      await restart(given);
      return;
    }
    const plain = cleanFields(given.metaFields);
    const sensitive = cleanFields(given.sensitiveMetaFields);
    if (given.metaFields) {
      startFields(plain, fields.sensitive);
    }
    Object.assign(fields.sensitive, sensitive);
    if (!session.current || !activation) {
      return;
    }
    hasKept = true;
    publish("ada.activation.started");
    state.announcement = "";
    await patch(
      compact({
        meta_variables: {
          ...plain,
          initialURL: page.url,
          introShown: fields.plain.introShown ?? false,
        },
        sensitive_meta_variables:
          Object.keys(sensitive).length > 0 ? sensitive : undefined,
      })
    );
    if (!scope.active) {
      return;
    }
    socket.close();
    publish("ada.activation.prepared", {});
    await connect();
    publish("ada.activation.complete", {});
    if (!given.skipGreeting && (given.greetingResponseId || given.greeting)) {
      await sending.greet({
        explicit: true,
        id: given.greetingResponseId ?? given.greeting,
      });
    }
  };

  const engine = {
    /** Follow the click on a bubble. */
    async accept(bubble: Bubble) {
      fields.plain.introShown = true;
      const { campaign: chosen, responseId } = bubble;
      proactive.close();
      if (!chosen) {
        await open(responseId ? { explicit: false, id: responseId } : {});
        return;
      }
      campaign = { engaged: false, key: chosen.key, opened: false };
      show();
      const work = async () => {
        await activate();
        // The message of the campaign can arrive before the answer to its request.
        const greets = canGreet();
        await patch({
          meta_variables: { proactive_conversation: chosen.key },
        });
        await wire.call("proactive_conversations/message", {
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          json: compact({
            chatter_token: session.current?.token,
            proactive_conversation_key: chosen.key,
            platform: "chat",
            language: labels.language,
            message_parameters: bubble.params,
          }),
          method: "POST",
        });
        if (chosen.playbookId) {
          await sending.playbook(chosen.playbookId, {}, {});
        }
        if (greets && !greeted && session.current) {
          await sendGreeting();
        }
      };
      await quietly(work());
    },
    activate,
    context,
    async deleteHistory() {
      await restart();
    },
    dispose() {
      controller.abort();
      scope.dispose();
      listeners.clear();
    },
    engage,
    extras: createExtras(context),
    get fields(): MetaFields {
      return { ...fields.plain };
    },
    files,
    greet,
    handoff,
    hide,
    history,
    get info() {
      // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
      return {
        unreadCount: isHeadless ? 0 : state.unread,
        isChatOpen: state.opened || isInline,
        isDrawerOpen: state.opened && !isInline,
        hasActiveChatter: session.current !== undefined,
        hasClosedChat: hasClosed,
      };
    },
    isHeadless,
    isInline,
    isVisible,
    keepFields,
    /** Close the drawer with one of the buttons in it. */
    leave(kind: "close_chat" | "minimize_chat") {
      hide();
      publish(`ada:${kind}`, {
        conversation_id: state.conversation ?? "",
        is_engaged: state.engaged,
      });
    },
    links,
    notifications,
    open,
    proactive,
    ratings,
    reset,
    async selectReply(id: string, index: number) {
      const message = transcript.all.find((item) => item.id === id);
      if (message?.content.type !== "quick_replies") {
        return refuse("MESSAGE_NOT_FOUND_OR_NOT_QUICK_REPLIES");
      }
      if (
        message.conversation !== undefined &&
        message.conversation !== state.conversation
      ) {
        return refuse("HISTORICAL_MESSAGE");
      }
      if (isAnswered(context, message)) {
        return refuse("ALREADY_ANSWERED");
      }
      if (state.outage !== "none") {
        return refuse("CHAT_OUTAGE");
      }
      if (state.uploading || files.uploading) {
        return refuse("UPLOAD_IN_PROGRESS");
      }
      const reply = message.content.replies[index];
      if (!reply) {
        return refuse("INDEX_OUT_OF_RANGE");
      }
      const isValid =
        reply.buttonType === "accepted_value"
          ? Boolean(reply.label || reply.value)
          : Boolean(reply.label && reply.target);
      if (!isValid) {
        return refuse("INVALID_QUICK_REPLY");
      }
      await engine.engage();
      const result = await sending.answerReply(message, reply, true);
      if (!result.accepted) {
        const { status } = result;
        if (status === undefined) {
          return refuse("SEND_DROPPED");
        }
        refuse(
          status >= 400 && status < 500 ? "SEND_FAILED" : "SEND_UNCONFIRMED"
        );
      }
    },
    sending,
    setFields: (next: MetaFields) => changeFields("plain", next),
    /** Set the language of the visitor, here and at the service. */
    async setLanguage(language: string) {
      await useLanguage(language);
      const token = session.current?.token;
      if (token && activation) {
        await wire.call(`chatters/chat/${encodeURIComponent(token)}/`, {
          json: { language: labels.language },
          method: "PATCH",
        });
      }
    },
    setSensitive: (next: MetaFields) => changeFields("sensitive", next),
    async setSound(enabled: boolean) {
      state.sound = enabled;
      state.toast = { key: enabled ? "SOUND_ENABLED" : "SOUND_DISABLED" };
      changed();
      if (enabled) {
        sound.play();
      }
      const token = encodeURIComponent(session.current?.token ?? "");
      await wire.call(`chatters/chat/${token}/`, {
        json: { play_alert_chime: enabled },
        method: "PATCH",
      });
    },
    setUrl(url: string) {
      if (page.url !== url) {
        page.url = url;
        proactive.evaluate();
      }
    },
    /** The visitor or the page opens the conversation. */
    skipGreeting() {
      greeted = true;
    },
    start() {
      if (isInline) {
        open();
        return;
      }
      if (isVisible) {
        proactive.evaluate();
      }
      if (!isHeadless) {
        quietly(checkMissed());
      }
    },
    /** Start over after the end of a conversation. */
    async startAgain() {
      context.thread.left = state.conversation;
      state.conversation = undefined;
      state.ended = false;
      state.engaged = false;
      context.thread.id = randomId();
      changed();
      await sending.greet({ handle: account.handle });
    },
    state,
    /** Hear about changes. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async track(key: string, value: number | undefined, meta: Fields) {
      // Pages without types can pass anything. Ada counts that as zero.
      const amount = numberOf(value) ?? 0;
      const [address = ""] = page.url.split("?");
      const details = Object.fromEntries(
        Object.entries(meta).filter(([name]) => name !== "_ada_url")
      );
      publish("ada:analytics", {
        data: compact({ ...meta, _ada_url: address, value: amount }),
        event: key,
      });
      await wire.call("business_events/track", {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        json: compact({
          event_key: key,
          value: amount,
          meta: { _ada_url: address, ...details },
          customer_query: { token: session.current?.token },
        }),
        keepalive: true,
        method: "POST",
      });
    },
    async triggerGreeting(greeting: Greeting = {}) {
      const isNew = activation === undefined;
      await activate();
      if (isNew && !state.opened) {
        await checkMissed();
      }
      if (greeting.id) {
        await sending.greet(greeting);
        greeted = true;
      } else {
        await greet(greeting);
      }
    },
    useLanguage,
    voice,
  };
  listeners.add(() => liveEvents.check());
  // The service ends idle sessions, but not while an agent has the chat.
  listeners.add(() => {
    const { current } = session;
    if (current && activation && (current.live ?? false) !== state.live) {
      session.update({ live: state.live });
    }
  });
  listeners.add(() => resume.save());
  listeners.add(() => voice.check());
  scope.add(() => voice.end());
  listeners.add(() => {
    for (const item of transcript.all) {
      links.preview(item);
    }
  });
  return engine;
};
export type Engine = ReturnType<typeof createEngine>;
