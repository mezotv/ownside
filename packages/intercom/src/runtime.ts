import { quietly } from "@ownside/core/async";
import { readCookie } from "@ownside/core/cookies";
import { observeHistory } from "@ownside/core/navigation";
import { readStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { safeLink } from "@ownside/widget/urls";

import { connectAbly } from "./ably.js";
import { createAnalytics, messageFacts } from "./analytics.js";
import { createBanners } from "./banner.js";
import { clearIdentityCookies, saveIdentityCookies } from "./cookies.js";
import type { Stored } from "./cookies.js";
import {
  continuable,
  createData,
  idOf,
  remember,
  roleOf,
  rowsOf,
  triggers as startedBy,
  unreadConversations,
  upsertRow,
} from "./data.js";
import { refusalOf } from "./email-gate.js";
import { createEntry } from "./entry.js";
import { codeOf, reportFailure } from "./errors.js";
import type { Events } from "./events.js";
import { createIncoming } from "./incoming.js";
import { intercomLabels } from "./labels.js";
import { reportContainer, reportLoaded } from "./layout-reports.js";
import { createLayout } from "./layout.js";
import { runAddress } from "./links.js";
import { createLoads } from "./loads.js";
import { createMatching } from "./matching.js";
import { createMessenger, createOverlay } from "./messenger.js";
import { createMetrics } from "./metrics.js";
import { createNotifications } from "./notifications.js";
import { createNudge } from "./nudge.js";
import type { IntercomOptions, IntercomSettings } from "./options.js";
import { conversationView } from "./paths.js";
import { followPresence } from "./presence.js";
import { connectNexus } from "./realtime.js";
import { createReopen } from "./reopen.js";
import { createSalesforce } from "./salesforce.js";
import type { Services } from "./services.js";
import { startSessionRecorder } from "./session-recorder.js";
import { createSession, isMobile } from "./session.js";
import { customAttributes, identityOf } from "./settings.js";
import { createSounds } from "./sounds.js";
import { createSurveys } from "./survey.js";
import { createTooltips, receivedKey } from "./tooltips.js";
import { createTours } from "./tour.js";
import { createTriggers } from "./triggers.js";

const day = 86_400_000;
const hour = 3_600_000;
// oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
const limits = {
  launcher: 300_000,
  duplicate: 60_000,
  page: 300_000,
  pings: 30,
  window: 1_800_000,
};
/** Rules that offer topics for a new conversation. */
const topicTypes = new Set(["inbound_custom_bot", "inbound_trigger"]);
const serializedTypes = new Set([
  "button_custom_bot",
  "fin_skill",
  "messenger_trigger",
  "triggerable_custom_bot",
]);

export type PingSource = "apiBoot" | "apiUpdate";

const jwtClaims = (jwt: Value): Fields => {
  const [, payload = ""] = (textOf(jwt) ?? "").split(".");
  try {
    return (
      parseFields(atob(payload.replaceAll("-", "+").replaceAll("_", "/"))) ?? {}
    );
  } catch {
    return {};
  }
};

/** Only http, https and `intercom:` addresses may open. */
const createOpener =
  ({ onLink }: IntercomOptions, run: Services["run"]) =>
  (address: string, sameTab = false) => {
    if (runAddress(address, run)) {
      return;
    }
    const url = safeLink(address);
    if (!url || onLink?.(url)) {
      return;
    }
    if (sameTab) {
      window.location.assign(url);
    } else {
      window.open(url, "_blank", "noopener");
    }
  };

/** One visitor session: from the first boot or update until the shutdown. */
export const startRuntime = (
  options: IntercomOptions,
  events: Events,
  stored: Stored,
  signal: AbortSignal,
  onReady: () => void,
  run: Services["run"],
  permission: AbortSignal
) => {
  const session = createSession(options, signal, permission);
  const data = createData();
  const { state } = session;
  const layout = createLayout(data, session);
  const reopen = createReopen(options.appId);
  const metrics = createMetrics(
    session,
    signal,
    () => data.user,
    () => layout.tag
  );
  let unread = 0;
  let ready = false;

  let ably: AbortController | undefined;
  let publish: Services["publish"] | undefined;
  const services: Services = {
    analytics: createAnalytics(data),
    data,
    emit(event, value) {
      // Only a failed boot is reported without the workspace feature for it.
      if (
        event !== "error" ||
        data.features.messenger_error_callbacks === true ||
        fieldsOf(value).type === "boot_failed"
      ) {
        events.emit(event, value);
      }
    },
    labels: { ...intercomLabels, ...options.labels },
    layout,
    metrics,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    navigate: (route) => messenger.go(route),
    openLink: createOpener(options, run),
    options,
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    overlay: () => overlay(),
    permission,
    publish: (name, event) => publish?.(name, event),
    run,
    salesforce: createSalesforce({ data, metrics, session, signal }),
    session,
    signal,
    sounds: createSounds(data, signal, () => layout.inline),
  };
  const overlay = createOverlay(services);
  const loads = createLoads(
    services,
    (answer) => {
      if (Array.isArray(answer.client_matches)) {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        matching.set(answer.client_matches);
      }
      if (data.features.nexus_ably === true && !ably) {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        listen();
      }
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      messenger.thread.synced();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      messenger.thread.suggest();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      messenger.embedded.ready();
    },
    (id) => {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void messenger.thread.load(
        id,
        "conversations list is ahead of the store"
      );
    }
  );
  let nexusStarted = false;
  const tours = createTours(services);
  const surveys = createSurveys(services);
  const banners = createBanners(services, (id) => {
    void tours.start(id);
  });
  const nudge = createNudge(services);
  const notifications = createNotifications(services);
  const tooltips = createTooltips(services);
  const ended = new Set<string>();

  const changed = () => {
    const waiting = unreadConversations(data).length;
    if (waiting !== unread) {
      unread = waiting;
      services.emit("unread", waiting);
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    messenger.setUnread(waiting);
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    if (!messenger.isOpen) {
      notifications.draw();
    }
    for (const [id, conversation] of data.conversations) {
      if (conversation.state !== "state_closed") {
        ended.delete(id);
      } else if (!ended.has(id)) {
        ended.add(id);
        services.emit("end", id);
      }
    }
  };
  const messenger = createMessenger(services, loads, {
    changed() {
      changed();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      entry.refresh();
    },
    closed() {
      changed();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      entry.follow();
    },
    async identify(email) {
      const { formError } = services.labels;
      let refusal: string | undefined = formError;
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      await ping("apiUpdate", { anonymous_email: email }, "", (value) => {
        refusal = refusalOf(value);
      });
      // Without the gate, the messenger keeps going whatever the service answers.
      if (data.features.enforce_upfront_email_collection !== true) {
        return;
      }
      return refusal === "" ? formError : refusal;
    },
    moved(route, open) {
      if (open) {
        reopen.save(route);
      } else {
        reopen.clear();
      }
    },
    opened() {
      notifications.clear();
      nudge.hide();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      entry.follow();
    },
    startTour: (id) => {
      void tours.start(id);
    },
  });
  const entry = createEntry(services, loads, messenger);
  const triggers = createTriggers(services, messenger.wait);

  const showConversation = (value: Value) => {
    const id = remember(data, value);
    if (id) {
      notifications.renew(id);
      changed();
      const conversation = data.conversations.get(id) ?? {};
      const facts = messageFacts(conversation);
      services.sounds.announce([conversation]);
      if (Object.values(facts).some(isPresent)) {
        services.analytics({
          conversation: id,
          facts,
          name: "Triggered Message",
          passive: true,
        });
      }
    }
  };
  /** Show the content that an answer brings. */
  const apply = (answer: Fields) => {
    const banner = fieldsOf(answer.banner);
    if (banner.banner_id) {
      banners.add({ ruleset_id: answer.ruleset_id, ...banner });
    }
    for (const name of ["custom_bot", "chat", "post"]) {
      showConversation(answer[name]);
    }
    const checklist = fieldsOf(answer.checklist);
    if (checklist.id) {
      data.checklists = upsertRow(data.checklists, checklist);
      messenger.refresh();
    }
    surveys.show(fieldsOf(answer.survey));
    tours.show(fieldsOf(answer.tour ?? answer.active_tour));
    const hint = fieldsOf(answer.nudge);
    if (hint.id && !messenger.isOpen) {
      nudge.show(hint);
    }
    if (answer.series_condition) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void ping("apiUpdate", {});
    }
    if (Array.isArray(answer.client_matches)) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      matching.set(answer.client_matches);
    }
  };
  const matching = createMatching(services, {
    matched(rule, answer) {
      const type = idOf(rule.ruleset_link_object_type);
      if (topicTypes.has(type)) {
        const { suggestions } = messenger.thread;
        suggestions.match(
          idOf(rule.ruleset_id),
          fieldsOf(rule.serialized_object)
        );
        messenger.thread.suggest();
        return;
      }
      if (serializedTypes.has(type)) {
        const trigger = fieldsOf(rule.serialized_object);
        if (trigger.selector) {
          triggers.attach(trigger);
        }
        return;
      }
      apply({ ruleset_id: rule.ruleset_id, ...answer });
    },
    refresh(rule) {
      const trigger = fieldsOf(rule.serialized_object);
      if (trigger.selector) {
        triggers.refresh(trigger);
      }
    },
    unmatched(rule) {
      if (rule.ruleset_link_object_type === "banner") {
        banners.removeRule(idOf(rule.ruleset_id));
      } else if (topicTypes.has(idOf(rule.ruleset_link_object_type))) {
        messenger.thread.suggestions.forget(idOf(rule.ruleset_id));
        messenger.thread.suggest();
      } else if (serializedTypes.has(idOf(rule.ruleset_link_object_type))) {
        triggers.detach(idOf(fieldsOf(rule.serialized_object).id));
      }
    },
  });
  /** Only a new page load gives this visitor a session again. */
  const expire = () => {
    if (data.features.stale_visitor_reload_prompt === true && !data.outdated) {
      data.outdated = true;
      messenger.thread.draw();
    }
  };
  /** Follow the channel of the visitor, and leave the one from before. */
  const listen = () => {
    ably?.abort();
    ably = new AbortController();
    connectAbly(
      services,
      AbortSignal.any([signal, ably.signal]),
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      incoming.ably,
      expire
    );
  };
  const incoming = createIncoming(services, {
    banners,
    changed,
    messenger,
    ping: () => {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      void ping("apiUpdate", {}, "");
    },
    renew: notifications.renew,
    surveys,
    tours,
  });

  const readTooltips = async () => {
    const answer = await session.read("/embedded/content");
    tooltips.set(rowsOf(answer?.tooltip_groups));
  };
  /** Take over everything that a ping returned. */
  const accept = async (answer: Fields) => {
    data.ping = answer;
    data.app = fieldsOf(answer.app);
    const { features, rtm } = fieldsOf(answer.modules);
    data.features = fieldsOf(features);
    // Once hidden, the address stays hidden for the whole session.
    state.hidesPage ||= data.features.hide_page_url === true;
    data.launcher = { ...data.launcher, ...fieldsOf(answer.launcher_settings) };
    if (!ready) {
      if (layout.selector) {
        reportContainer(services);
      } else {
        layout.drawn();
      }
    }
    data.user = fieldsOf(answer.user);
    state.activeCompany = idOf(data.user.active_company_id) || "-1";
    state.anonymousId = textOf(data.user.anonymous_id) ?? state.anonymousId;
    state.anonymousSession =
      textOf(answer.anonymous_session) ?? state.anonymousSession;
    saveIdentityCookies(options.appId, answer, state.settings, stored);
    messenger.configure();
    if (!ready) {
      reportLoaded(services);
      layout.drawn();
    }
    messenger.refresh();
    services.sounds.dismiss(
      listOf(answer.unread_dismissed_conversation_ids).map(idOf)
    );
    services.salesforce.wake();
    if (Array.isArray(answer.checklists)) {
      data.checklists = rowsOf(answer.checklists);
    }
    if (Array.isArray(answer.banners)) {
      banners.set(rowsOf(answer.banners));
    }
    if (Array.isArray(answer.tooltip_groups)) {
      tooltips.set(rowsOf(answer.tooltip_groups));
    }
    if (Array.isArray(answer.client_matches)) {
      matching.set(answer.client_matches);
    }
    surveys.show(fieldsOf(answer.survey));
    tours.show(fieldsOf(answer.active_tour));
    const endpoints = listOf(fieldsOf(rtm).endpoints).filter(isText);
    if (endpoints.length && !nexusStarted) {
      nexusStarted = true;
      publish = connectNexus(services, endpoints, incoming.nexus);
    }
    if (listOf(answer.unread_conversation_ids).length) {
      await loads.conversations("createOrUpdateUser");
      changed();
    }
  };

  let chain = Promise.resolve();
  let sent: number[] = [];
  const fail = (code: string, booting: boolean) => {
    const method = booting ? "boot" : "update";
    reportFailure(
      services.emit,
      { method, type: `${method}_failed`, what: method },
      code
    );
  };
  /** Cookies of marketing tools that the workspace connects to its visitors. */
  const enrichment = () => {
    if (!options.enrichmentCookies) {
      return "{}";
    }
    if (navigator.doNotTrack === "1") {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      return JSON.stringify({
        marketo_tracking_cookie: null,
        hubspot_tracking_cookie: null,
      });
    }
    const { features } = data;
    const marketo =
      features.marketo_enrichment_installed === true && readCookie("_mkto_trk");
    const hubspot =
      features.hubspot_installed === true && readCookie("hubspotutk");
    return JSON.stringify({
      ...(marketo && { marketo_tracking_cookie: marketo }),
      ...(hubspot && { hubspot_tracking_cookie: hubspot }),
    });
  };
  /** Pings run one after another, so that each one knows the visitor. */
  const ping = (
    source: PingSource,
    attributes: Fields,
    internal?: string,
    onAnswer?: (value: Fields) => void
  ) => {
    const now = Date.now();
    sent = sent.filter((time) => now - time < limits.window);
    if (sent.length >= limits.pings) {
      return chain;
    }
    sent.push(now);
    const previous = chain;
    const answered = async () => {
      await previous;
      const answer = await quietly(
        session.ping(
          { sampling: false, source },
          { attributes, internal: internal ?? enrichment() }
        )
      );
      if (signal.aborted) {
        return;
      }
      const value = fieldsOf(answer?.value);
      if (answer) {
        onAnswer?.(value);
      }
      if (!answer?.ok || !fieldsOf(value.user).id) {
        fail(codeOf(answer), source === "apiBoot");
        return;
      }
      await quietly(accept(value));
      if (!ready && !signal.aborted) {
        ready = true;
        onReady();
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        begin();
      }
    };
    chain = answered();
    return chain;
  };

  const fromAddress = () => {
    const query = new URLSearchParams(window.location.search);
    const survey = query.get("intercom_survey_id");
    const checklist = query.get("intercom_checklist_id");
    const trigger =
      query.get("utm_medium") === "email" ? startedBy.email : startedBy.link;
    if (survey && /^\d+$/u.test(survey)) {
      void surveys.start(survey, trigger);
    }
    if (checklist && /^\d+$/u.test(checklist)) {
      messenger.go({ id: checklist, trigger, view: "checklist" });
    }
    tours.fromAddress();
  };
  const adopted = (first: boolean) => {
    if (first) {
      expire();
    }
    if (data.features.stale_visitor_reidentify === true && ably) {
      listen();
      expire();
    }
  };
  /** Runs once, right after the first ping and the commands that waited for it. */
  const begin = () => {
    followPresence(services, stored, {
      adopted,
      gone: () => run("shutdown"),
      present: () => messenger.thread.present(),
    });
    fromAddress();
    if (layout.inline || layout.name === "spotlight") {
      messenger.mount();
      return;
    }
    entry.follow();
    if (messenger.isOpen || isMobile()) {
      return;
    }
    const last = reopen.read();
    if (last) {
      messenger.go(last, { visitor: false });
    } else if (data.launcher.auto_open === true) {
      messenger.open(false, false);
    }
  };

  let launcherAsked = false;
  const readLauncher = async () => {
    if (launcherAsked) {
      return;
    }
    launcherAsked = true;
    const answer = await session.read("/launcher_settings");
    if (answer && !ready) {
      data.launcher = answer;
      messenger.configure();
    }
  };
  /** Draw what changed after new settings from the page. */
  const redrawLayout = () => {
    messenger.configure();
    if (ready) {
      messenger.follow();
      entry.follow();
    }
  };

  let launcherPage = { at: Date.now(), url: window.location.href };
  /** A workspace can show another launcher at each address. */
  const renewLauncher = async () => {
    const now = Date.now();
    const url = window.location.href;
    if (
      data.features.url_based_client_matching !== true ||
      (launcherPage.url === url && now - launcherPage.at < limits.launcher)
    ) {
      return;
    }
    launcherPage = { at: now, url };
    const answer = await session.read("/launcher_settings");
    if (answer && !signal.aborted && url === window.location.href) {
      data.launcher = answer;
      messenger.configure();
    }
  };
  let address = window.location.href;
  const followAddress = () => {
    if (address !== window.location.href) {
      address = window.location.href;
      void quietly(renewLauncher());
    }
  };
  signal.addEventListener(
    "abort",
    observeHistory(window.history, followAddress),
    {
      once: true,
    }
  );
  window.addEventListener("popstate", followAddress, { signal });

  let page: { at: number; key: string } | undefined;
  const viewPage = () => {
    if (state.hidesPage) {
      return;
    }
    const key = `${window.location.href} ${idOf(data.user.id)}`;
    if (page?.key !== key || Date.now() - page.at > limits.page) {
      page = { at: Date.now(), key };
      void session.read("/page_view_events");
    }
  };
  /** Keep what configures the messenger. Attributes belong to one ping only. */
  const take = (settings: IntercomSettings) => {
    const attributes = customAttributes(settings);
    const next = Object.fromEntries(
      Object.entries(settings).filter(
        ([name]) => !(name in attributes) && name !== "custom_data"
      )
    );
    state.settings = { ...state.settings, ...next };
    const identity = identityOf(state.settings);
    const moved = JSON.stringify(identity) !== JSON.stringify(state.identity);
    state.identity = identity;
    return { attributes, moved };
  };
  const setTokens = async (tokens: Fields) => {
    await chain;
    if (!signal.aborted && data.user.id) {
      await session.read("/user_auth_tokens", {
        auth_tokens: JSON.stringify(tokens),
      });
    }
  };
  /** Tokens for the workspace's own API calls go out after the visitor is known. */
  const shareTokens = ({ auth_tokens: tokens }: IntercomSettings) => {
    if (isFields(tokens)) {
      void setTokens(tokens);
    }
  };
  let lastUpdate: { at: number; key: string } | undefined;

  const update = (settings: IntercomSettings) => {
    const { attributes, moved } = take(settings);
    const now = Date.now();
    const key = JSON.stringify([attributes, state.identity]);
    const known = Object.keys(attributes).length > 0 || moved;
    if (moved) {
      data.conversations.clear();
      data.loaded.clear();
      loads.reset();
    }
    redrawLayout();
    if (!known && ready && now - (sent.at(-1) ?? 0) < hour) {
      viewPage();
      return;
    }
    if (lastUpdate?.key === key && now - lastUpdate.at < limits.duplicate) {
      return;
    }
    lastUpdate = { at: now, key };
    loads.expire();
    const renew = async () => {
      await ping("apiUpdate", attributes);
      if (!signal.aborted) {
        await messenger.renewHome();
      }
    };
    void renew();
  };

  return {
    apply,
    boot(settings: IntercomSettings, first = true) {
      const { attributes } = take(settings);
      lastUpdate = undefined;
      if (first) {
        const received = Number(readStorage("localStorage", receivedKey));
        if (received && Date.now() - received < day) {
          void readTooltips();
        }
        void readLauncher();
      }
      const answered = ping(first ? "apiBoot" : "apiUpdate", attributes);
      shareTokens(settings);
      if (first) {
        void startSessionRecorder(services, answered);
      }
      return answered;
    },
    /** Forget the visitor and send what is left. */
    close(clear: boolean) {
      metrics.add(["shutdown", "messenger", "messenger", "from_api"], {
        clear_cookies: clear,
      });
      if (clear) {
        if (data.features.server_logout === true && state.anonymousSession) {
          void session.read("/logout", {}, { keepalive: true });
        }
        clearIdentityCookies(options.appId, state.settings, data.app);
        reopen.clear();
        state.anonymousId = undefined;
      }
      state.anonymousSession = undefined;
      state.activeCompany = undefined;
      void metrics.flush(true);
    },
    data,
    /** Show the messenger inside a page element, or as before. */
    embed(container?: string) {
      layout.start(container);
      redrawLayout();
    },
    entry,
    events,
    layout,
    loads,
    messenger,
    metrics,
    notifications,
    async ongoing() {
      if (!data.conversations.size) {
        await loads.conversations("getOngoingConversation");
      }
      const found = continuable(data);
      return { conversationId: found ? idOf(found.id) : null };
    },
    ping,
    get ready() {
      return ready;
    },
    session,
    /** Texts of the shopping suggestions that the page may show itself. */
    smartSuggestions: () =>
      rowsOf(data.launcher.ecommerceSmartSuggestionWidget).flatMap((item) =>
        isText(item.text) ? [item.text] : []
      ),
    async startConversation(text: string, append: boolean) {
      const { current } = messenger.thread;
      const shown =
        messenger.shown() ?? (current === "new" ? undefined : current);
      await loads.open(shown && conversationView(shown));
      const [open] = listOf(data.open.open_inbound_conversation_ids).map(idOf);
      if (signal.aborted) {
        return;
      }
      const joins =
        append && open && data.user.prevent_multiple_inbound_conversation;
      if (!joins && messenger.thread.holdsMessages) {
        messenger.go({ text, view: "conversation" }, { visitor: false });
        return;
      }
      messenger.go(
        joins
          ? { id: open, view: "conversation" }
          : {
              skipsTopics:
                data.features.start_conversation_skips_inbound_suggestions ===
                true,
              view: "conversation",
            },
        { visitor: false }
      );
      void messenger.thread.sendText(text, false, { fromPage: true });
    },
    surveys,
    tours,
    async trackEvent(name: string, metadata?: Fields) {
      const answer = await quietly(
        session.send("/events", {
          event_list: JSON.stringify({
            data: [{ event_name: name, metadata }],
          }),
        })
      );
      if (answer?.ok && !signal.aborted) {
        for (const item of rowsOf(answer.value)) {
          apply(item);
        }
      }
    },
    /** Open a bot that a page button starts. */
    triggerBot(ruleset: string, extra: Fields, reattach: boolean) {
      const rule = [
        ...rowsOf(data.open.client_matches),
        ...rowsOf(data.ping.client_matches),
      ].find(
        (item) =>
          idOf(item.ruleset_id) === ruleset &&
          item.ruleset_link_object_type === "button_custom_bot"
      );
      const trigger = fieldsOf(rule?.serialized_object);
      if (!trigger.id) {
        return;
      }
      if (reattach) {
        triggers.attach(trigger);
      }
      return triggers.fire(idOf(trigger.id), extra);
    },
    triggers,
    get unread() {
      return unread;
    },
    update(settings: IntercomSettings = {}) {
      update(settings);
      shareTokens(settings);
    },
    whoami(): Fields {
      const claims = jwtClaims(state.identity.intercom_user_jwt);
      const user =
        claims.user_id ?? data.user.user_id ?? state.identity.user_id;
      const email = claims.email ?? data.user.email ?? state.identity.email;
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      return {
        intercom_user_id: data.user.id,
        role: roleOf(data.user.role),
        app_id: options.appId,
        ...(user ? { user_id: user } : null),
        ...(email ? { email } : null),
      };
    },
  };
};

export type Runtime = ReturnType<typeof startRuntime>;
