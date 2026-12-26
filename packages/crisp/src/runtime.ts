import { observeHistory } from "@ownside/core/navigation";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { createActivity } from "./activity.js";
import { createBrowsing } from "./browsing.js";
import { createCallPanel } from "./call-panel.js";
import { canCall, createCall } from "./call.js";
import type { Call } from "./call.js";
import { createChatController } from "./chat.js";
import type { ChatController } from "./chat.js";
import { isEmail, isPhone } from "./checks.js";
import { createCommands } from "./commands.js";
import type { Commands } from "./commands.js";
import { askConsent } from "./consent-banner.js";
import { createDevice } from "./device.js";
import type { Events } from "./events.js";
import { personOf } from "./images.js";
import { crispLabels } from "./labels.js";
import { detectLocale, listLocales } from "./locale.js";
import type { CrispOptions } from "./options.js";
import { createSessionCookie, createSocketFlag } from "./session-cookie.js";
import { clockText, loadSettings } from "./settings-api.js";
import { parseWebsite, pluginSettings } from "./settings.js";
import { createSigner } from "./signature.js";
import { createSocket } from "./socket.js";
import { createSound } from "./sound.js";
import { clearStamps } from "./stamps.js";
import { createState } from "./state.js";
import { createStream } from "./stream.js";
import { createSync } from "./sync.js";
import { createTickets } from "./ticket.js";
import { createTriggers } from "./triggers.js";
import type { Triggers } from "./triggers.js";
import { isFullView, isMobileView } from "./visibility.js";
import { createVisitor } from "./visitor.js";
import type { Wire } from "./wire.js";

export interface RuntimeHost {
  events: Events;
  /** The session can take commands. */
  onReady: (commands: Commands) => void;
  /** The page asked for a new session. */
  onReset: () => void;
}

/** Steps that earlier parts need before they are defined. */
interface LateSteps {
  enter?: () => void;
  keepAlive?: () => void;
  reset?: (reload: boolean) => void;
}

const triggerPlugin = "urn:crisp.im:triggers:0";
const hugoPlugin = "urn:crisp.im:hugo:0";
const maximumRetries = 3;

/** One run of the chat, from the first request until it is disposed. */
export const startRuntime = (
  options: CrispOptions,
  signal: AbortSignal,
  host: RuntimeHost
) => {
  const { websiteId } = options;
  const { events } = host;
  const scope = createScope();
  const abort = new AbortController();
  scope.add(() => abort.abort());
  const labels = {
    ...crispLabels,
    ...options.labels,
    channels: { ...crispLabels.channels, ...options.labels?.channels },
  };
  const cookie = createSessionCookie(options);
  const socketFlag = createSocketFlag(websiteId);
  const tickets = createTickets(websiteId, abort.signal);
  const sign = createSigner(options.platform);
  const sound = createSound();
  scope.add(sound.dispose);
  let describeDevice = createDevice();
  const connected = Promise.withResolvers<null>();
  let { merge, session } = cookie.resolve();
  let resumed = session !== undefined;
  let createToken = "";
  let socketTicket: string | undefined;
  let retries = 0;
  let locale = detectLocale(options.locale);
  let available = false;
  let joins = 0;
  let ended = false;
  let offline = false;
  let chat: ChatController | undefined;
  let call: Call | undefined;
  let triggers: Triggers | undefined;

  const late: LateSteps = {};
  const wire: Wire = {
    options,
    scope,
    session: { id: session?.id ?? "" },
    sign,
    signal: abort.signal,
    socket: createSocket({
      onConnect: () => late.enter?.(),
      reconnect: true,
      url: "wss://client.relay.crisp.chat/",
    }),
    tickets,
  };
  const { socket } = wire;
  scope.add(() => {
    ended = true;
    socket.dispose();
  });
  const stream = createStream();
  signal.addEventListener(
    "abort",
    () => {
      // A call or a co-browsing session that ends now must not send its farewell.
      stream.dispose();
      scope.dispose();
    },
    { once: true }
  );
  const visitor = createVisitor(wire, () => late.keepAlive?.());
  const sync = createSync(wire);
  const state = createState(wire, sync);
  const { on } = socket;

  const capabilities = [
    ...(options.recorder === false ? [] : ["browsing"]),
    ...(canCall() ? ["call"] : []),
  ];
  const client = () => ({
    capabilities,
    locales: listLocales(options.locale),
    timezone: new Date().getTimezoneOffset(),
    useragent: navigator.userAgent,
    website_id: websiteId,
  });
  const create = () => {
    const signature = sign(websiteId, socket.id, createToken);
    socket.emit("session:create", {
      ...client(),
      create_token: createToken,
      website_domain: window.location.hostname,
      ...(options.tokenId && { token_id: options.tokenId }),
      ...(options.tester && { tester: true }),
      ...(signature && { signature }),
      ...(socketTicket && { ticket: { token: socketTicket } }),
    });
  };
  const join = (id: string) => {
    const signature = sign(id, socket.id);
    const device = describeDevice();
    joins += 1;
    socket.emit("session:join", {
      ...client(),
      children: true,
      expire: 300_000,
      session_id: id,
      storage: true,
      sync: resumed || Boolean(options.tokenId) || joins > 1,
      ...(session?.token && { session_token: session.token }),
      ...(device && { device }),
      ...(merge && {
        merge: {
          session_id: merge.id,
          ...(merge.token && { session_token: merge.token }),
        },
      }),
      ...(signature && { signature }),
    });
    merge = undefined;
  };
  late.enter = () => {
    if (session) {
      join(session.id);
    } else {
      create();
    }
  };

  const showError = () => globalThis.reportError?.(new Error(labels.error));
  const loadPrelude = async () => {
    const prelude = await loadSettings(
      `website/${websiteId}/prelude/`,
      abort.signal,
      clockText(5)
    );
    createToken = textOf(prelude.token) ?? "";
    return prelude;
  };
  const retryCreate = async (reason: string) => {
    if (retries >= maximumRetries) {
      showError();
      return;
    }
    retries += 1;
    if (reason === "invalid_create_token") {
      await loadPrelude();
    } else if (reason === "please_send_ticket") {
      socketTicket = await tickets.socket(socket.id);
    } else {
      showError();
      return;
    }
    if (!ended) {
      create();
    }
  };

  const website = async (reply: Fields) => {
    const settings = await loadSettings(
      `website/${websiteId}/`,
      abort.signal,
      String(reply.buster ?? "")
    );
    // Without a session there is no picture version to ask for.
    return parseWebsite(settings, joins ? reply : {});
  };
  const setContact = (kind: "email" | "phone", value: string) => {
    if (kind === "email" ? !isEmail(value) : !isPhone(value) || !value) {
      return false;
    }
    visitor.set(kind, value);
    chat?.contactKnown();
    events.emit(`user:${kind}:changed`, value);
    return true;
  };
  const activity = createActivity(wire, {
    pause: socket.disconnect,
    resume: socket.connect,
  });
  late.keepAlive = activity.soon;
  const ready = async () => {
    if (!chat || joins === 0) {
      socket.connect();
      await connected.promise;
    }
  };
  /** Commands wait for the visitor to open a chat that starts offline. */
  const connection = async () => {
    await (offline ? connected.promise : ready());
  };
  const runPlugin = (urn: string, data: Fields, target?: string) =>
    socket.emit("session:plugin:action", {
      data,
      urn,
      ...(target && target !== wire.session.id && { session_id: target }),
    });

  const build = async (reply: Fields) => {
    const site = await website(reply);
    if (ended) {
      return;
    }
    locale = detectLocale(options.locale || site.locale);
    if (options.hideBranding) {
      site.branding = false;
    }
    available = reply.users_available === true || (!joins && site.online);
    const controller = createChatController(wire, {
      available: () => available,
      events,
      labels,
      locale: () => locale,
      onReachable: activity.soon,
      onStart: () => socketFlag.set(true),
      play: sound.play,
      setContact,
      state,
      sync,
      visitor,
      website: site,
    });
    chat = controller;
    const rules = createTriggers(
      {
        country: site.country ?? "",
        domain: site.domain,
        hasMessages: controller.hasMessages,
        isAvailable: () => available,
        isInvisible: () => !controller.isVisible(),
        isMobile: () => isMobileView(options),
        locale: () => locale,
        onFired(identifier, name) {
          socket.emit("trigger:fired", { identifier, name });
          rules.markProcessed([identifier]);
        },
        onMessage: (text, fingerprint, asWebsite) =>
          controller.showLocal("text", text, fingerprint, asWebsite),
        onOpen: () => controller.start("open"),
        onQuickReplies(choices) {
          if (choices.length && !controller.hasMessages()) {
            controller.prompts.set(wire.session.id, "quick", {
              actions: choices.map((label) => ({ id: label, label })),
            });
          }
        },
        onSound: () => sound.play("message"),
        async remember(identifiers, done) {
          await connection();
          state.set("trigger", identifiers, undefined, { done });
          await controller.start("small");
        },
        scope,
        websiteId,
      },
      pluginSettings(site, triggerPlugin)
    );
    triggers = rules;
    state.on("trigger", (_session, value) => rules.markProcessed(value));
    const { faces } = controller;
    const watching = faces.face(160, faces.website);
    const panel = createCallPanel(
      controller.chat.host,
      labels,
      () => call,
      (user, size) => faces.face(size, personOf(user))
    );
    scope.add(panel.dispose);
    call = createCall(wire, stream, {
      onLocal: (media) => panel.setMedia("local", media),
      onRemote: (media) => panel.setMedia("remote", media),
      onStage(stage, name) {
        panel.setStage(stage, name);
        if (stage === "ringing") {
          sound.play("ring");
        }
      },
    });
    let endBanner: (() => void) | undefined;
    scope.add(() => endBanner?.());
    const browsing = createBrowsing(wire, stream, {
      ask(answer) {
        endBanner = askConsent(controller.chat.host, labels, watching, answer);
      },
      ignoresPrivacy: () => site.flag.ignore_privacy,
      onActive(active, stop) {
        endBanner?.();
        endBanner = active
          ? askConsent(controller.chat.host, labels, watching, undefined, stop)
          : undefined;
      },
    });
    scope.listen(window, "pagehide", () => {
      browsing.suspend();
      socket.disconnect();
      stream.release();
    });
    scope.listen(window, "pageshow", ({ persisted }) => {
      if (persisted) {
        socket.connect();
        browsing.resume();
      }
    });
    if (options.lockMaximized) {
      controller.start("large");
    }
    return { browsing, controller, rules, site };
  };

  const finish = (
    {
      browsing,
      controller,
      rules,
      site,
    }: NonNullable<Awaited<ReturnType<typeof build>>>,
    stored: Fields
  ) => {
    const commands = createCommands({
      available: () => available,
      chat: controller,
      connection,
      events,
      identifier: () => wire.session.id || undefined,
      mute: sound.mute,
      options,
      reset: (reload) => late.reset?.(reload),
      runPlugin,
      setLocale(next) {
        locale = detectLocale(next);
        controller.refresh();
      },
      triggers: rules,
      visitor,
      website: site,
    });
    controller.refresh();
    if (Object.keys(stored).length) {
      if (isFullView(options)) {
        state.set("maximized", false);
      }
      controller.start(state.get("maximized") === true ? "large" : "small");
    }
    scope.timeout(() => {
      host.onReady(commands);
      events.emit("session:loaded", wire.session.id || null);
      rules.start();
      browsing.resume();
      scope.timeout(controller.prepareTip, 250);
      if (
        site.flag.availability_tooltip &&
        !controller.initialized &&
        !isFullView(options)
      ) {
        scope.timeout(() => {
          if (!controller.initialized && controller.isVisible()) {
            controller.view.setTip(true);
          }
        }, 5000);
      }
    }, 0);
  };

  const restore = (reply: Fields) => {
    const { id } = wire.session;
    const storage = fieldsOf(reply.storage);
    const missed = fieldsOf(reply.sync);
    const stored = fieldsOf(storage.state);
    state.restore(stored, id);
    chat?.messages.restore(id, storage.message, missed.messages);
    chat?.noteHistory(id);
    chat?.resolve(id, reply);
    for (const item of listOf(reply.children)) {
      const child = fieldsOf(item);
      const childId = textOf(child.session_id);
      if (childId) {
        const content = fieldsOf(child.storage);
        chat?.addSession(childId);
        state.restore(fieldsOf(content.state), childId);
        chat?.messages.restore(
          childId,
          content.message,
          fieldsOf(child.sync).messages
        );
        chat?.noteHistory(childId);
        chat?.resolve(childId, child);
      }
    }
    triggers?.markProcessed(stored.trigger);
    return stored;
  };
  const joined = async (reply: Fields) => {
    if (reply.error) {
      if (retries < maximumRetries) {
        retries += 1;
        cookie.clear();
        session = undefined;
        joins = 0;
        resumed = false;
        describeDevice = createDevice();
        create();
      } else {
        showError();
      }
      return;
    }
    const id = textOf(reply.session_id) ?? session?.id;
    if (!id) {
      return;
    }
    session = { ...session, id };
    wire.session.id = id;
    const hash = textOf(reply.session_hash);
    if (hash) {
      wire.session.hash = hash;
    }
    cookie.save(session);
    if (reply.socket === false && reply.initiated !== true) {
      socketFlag.set(false);
    }
    available = reply.users_available === true;
    if (chat) {
      visitor.accept(reply);
      for (const message of listOf(fieldsOf(reply.sync).messages)) {
        chat.messages.catchUp(id, fieldsOf(message));
      }
      chat.refresh();
      connected.resolve(null);
      return;
    }
    const built = await build(reply);
    if (built) {
      const stored = restore(reply);
      visitor.accept(reply);
      connected.resolve(null);
      finish(built, stored);
    }
  };

  const reset = (reload: boolean) => {
    cookie.clear();
    socketFlag.clear();
    clearStamps();
    if (reload) {
      window.location.reload();
    } else {
      socket.disconnect();
      host.onReset();
    }
  };

  late.reset = reset;
  on("session:created", (reply) => {
    const error = textOf(reply.error);
    const id = textOf(reply.session_id);
    if (error || !id) {
      retryCreate(error ?? "");
      return;
    }
    const token = textOf(reply.session_token);
    session = token ? { id, token } : { id };
    join(id);
  });
  on("session:joined", joined);
  on("session:request:purge", () => reset(false));
  on("session:request:tool", async (data) => {
    if (
      data.command !== "execute_tool" ||
      listOf(data.originator).join(":") !== "hugo"
    ) {
      return;
    }
    const { id, options: values, tool } = fieldsOf(data.payload);
    const handler = events.get(`hugo:tool:${String(tool)}`);
    if (!tool || !handler) {
      return;
    }
    const target = textOf(data.session_id);
    try {
      const result = await handler(values ?? {}, id, target);
      runPlugin(
        hugoPlugin,
        {
          id,
          tool,
          type: "tool:result",
          ...(result !== undefined && { result }),
        },
        target
      );
    } catch (error) {
      globalThis.reportError?.(error);
    }
  });
  on("website:users:available", (_fields, raw) => {
    const next = raw === true || fieldsOf(raw).available === true;
    if (next !== available) {
      available = next;
      chat?.refresh();
      events.emit("website:availability:changed", next);
    }
  });
  on("session:state", (data) =>
    state.receive(data, textOf(data.session_id) ?? wire.session.id)
  );
  for (const name of ["email", "phone", "nickname", "avatar"] as const) {
    on(`session:set_${name}`, (data) => {
      visitor.adopt(name, data[name]);
    });
  }
  on("session:set_data", (data) => visitor.adoptData(fieldsOf(data.data)));
  on("session:set_segments", (data) => visitor.adoptSegments(data.segments));

  const navigate = () => {
    scope.timeout(() => {
      if (!joins) {
        return;
      }
      const device = describeDevice();
      if (device && socket.connected) {
        socket.emit("session:device", device);
      }
      triggers?.navigate();
      chat?.refresh();
    }, 100);
  };
  scope.add(observeHistory(window.history, navigate));
  scope.listen(window, "popstate", navigate);
  scope.listen(window, "hashchange", navigate);

  const begin = async () => {
    try {
      const prelude = await loadPrelude();
      if (ended) {
        return;
      }
      if (prelude.error) {
        showError();
        return;
      }
      if (socketFlag.off || prelude.socket === false) {
        offline = prelude.socket === false;
        const built = await build({ buster: prelude.buster });
        if (built) {
          finish(built, {});
        }
      } else {
        socket.connect();
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        globalThis.reportError?.(error);
      }
    }
  };
  begin();

  return {
    get sessionId() {
      return wire.session.id || undefined;
    },
  };
};
