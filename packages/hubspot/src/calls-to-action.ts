import { quietly } from "@ownside/core/async";
import { isCallable } from "@ownside/core/callable";
import { exposeGlobal, later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ChatPage } from "./cta-chat.js";
import {
  apiAddress,
  hasAudience,
  idOf,
  isEmbedded,
  kindOf,
  readVisitOf,
} from "./cta-config.js";
import type { CtaPlace } from "./cta-config.js";
import { createEmbeds } from "./cta-embeds.js";
import type { CtaFrame, CtaMessage } from "./cta-frame.js";
import { loadFrequencies } from "./cta-frequency.js";
import type { Frequencies } from "./cta-frequency.js";
import { createInlines } from "./cta-inline.js";
import { openAddress, redirectAddress } from "./cta-links.js";
import { followMedia } from "./cta-media.js";
import { createOverlays } from "./cta-overlays.js";
import { createScanner } from "./cta-page.js";
import { countCta, createCtaTracking } from "./cta-tracking.js";
import type { CtaTrigger } from "./cta-triggers.js";
import { withoutVisitor } from "./link-record.js";
import { request } from "./page-request.js";
import { follow, takeAll } from "./queues.js";

export type CtaEvent =
  | "onCallToActionClosed"
  | "onCallToActionFormSubmitted"
  | "onCallToActionMeetingBooked"
  | "onCallToActionNavigated"
  | "onCallToActionReady"
  | "onCallToActionReplacedInlineHTML"
  | "onCallToActionViewed";
export type CtaListener = (detail: Fields) => void;
export interface CtaRequest {
  contentId: number;
  options: {
    /** The elements in which an embedded call to action appears. */
    elementToEmbed?: HTMLElement | readonly HTMLElement[];
    onNavigate?: () => void;
    openInNewTab?: boolean;
  };
}
/** HubSpot's `HubSpotCallsToActions` global. */
export interface CallsToAction {
  close: (id: number) => void;
  closeAll: () => void;
  off: (event: CtaEvent) => void;
  on: (event: CtaEvent, listener: CtaListener) => void;
  /** Ask HubSpot again which calls to action suit the visitor and the address. */
  refresh: () => void;
  /** Look for new elements of calls to action in the page. */
  scan: () => void;
}
export interface CtaPage extends ChatPage {
  HubSpotCallsToActions?: CallsToAction;
  __PRIVATE__HubspotCtaClient?: {
    loadCta: (wanted: CtaRequest) => Promise<null>;
  };
  _registerAvailablePopup?: (name: string, kind: string) => void;
  disabledHsPopups?: string[];
  hsCallsToActionsReady?: (() => void)[];
  hsCtasOnReady?: (() => void)[];
  hsInEditor?: boolean;
  hsVars?: Fields;
  hubspot_web_interactives_running?: boolean;
}
export interface CtaHost {
  api: string;
  /** Facts from the tracker. */
  facts: () => Fields;
  /** Whether a message comes from the page or from HubSpot. */
  isTrusted: (event: MessageEvent) => boolean;
  page: CtaPage;
  portalId: string;
  region: string;
  /** The HTML of the page has changed. */
  replaced: () => void;
  sites: string;
  track: (command: readonly Value[]) => void;
}

/** Accounts for which HubSpot has turned on a different behavior. */
const reloading = new Set(["23273748", "19651225"]);
const closing = new Set(["23273748", "1854059"]);
const formViews = new Set([
  "trackFormInteraction",
  "trackFormView",
  "trackFormVisible",
]);
const names = new Map<string, CtaEvent>([
  ["HS_CTA_CLOSE_INTERACTIVE", "onCallToActionClosed"],
  ["HS_CTA_FORM_SUBMITTED", "onCallToActionFormSubmitted"],
  ["HS_CTA_MEETINGS_BOOKING_SUCCESS", "onCallToActionMeetingBooked"],
  ["HS_CTA_NAVIGATE_PAGE", "onCallToActionNavigated"],
  ["HS_CTA_STARTED", "onCallToActionReady"],
]);

/** Run a task at most once a second. A press in between runs it afterwards. */
const calmly = (signal: AbortSignal, task: () => void) => {
  let last = 0;
  let cancel: (() => void) | undefined;
  const run = () => {
    cancel?.();
    cancel = undefined;
    last = Date.now();
    task();
  };
  return () => {
    if (signal.aborted) {
      return;
    }
    if (Date.now() - last >= 1000) {
      run();
    } else {
      cancel ??= later(signal, 1000, run);
    }
  };
};
const isHubSpotPage = (page: CtaPage) =>
  Boolean(fieldsOf(page.hsVars).portal_id) ||
  document.querySelector('meta[name="generator" i][content="HubSpot"]') !==
    null;
const pageIdOf = (page: CtaPage) => {
  const { analytics_page_id: first, page_id: second } = fieldsOf(page.hsVars);
  return first || second;
};
const runTask = (task: () => void) => {
  if (isCallable(task)) {
    task();
  }
};
const runReady = (queue: (() => void)[], signal: AbortSignal) => {
  takeAll(queue, runTask);
  follow(queue, runTask, signal);
};

/** What the page asked for with `loadCta`. */
interface Wish {
  elements: readonly HTMLElement[];
  onNavigate?: (() => void) | undefined;
  openInNewTab?: boolean | undefined;
  resolve: (value: null) => void;
}

const begin = (
  host: CtaHost,
  frequencies: Frequencies,
  signal: AbortSignal
) => {
  const { page, portalId } = host;
  const configs = new Map<number, Fields>();
  const frames = new Map<number, Set<CtaFrame>>();
  const gates = new Set<string>();
  const listeners = new Map<CtaEvent, CtaListener[]>();
  const wishes = new Map<number, Wish>();
  const scheduled = new Set<number>();
  const viewed = new Set<number>();
  const formReports = new Map<number, Value[][]>();
  const mobileExits = new Set<number>();
  const scanner = createScanner();
  const first = scanner.scan();
  /** A call to action that takes the place of another as soon as it is known. */
  let replacing: [wanted: number, from: number] | undefined;
  let visit = readVisitOf();
  let analytics: Fields = {};
  let isLoaded = false;
  let hasFailed = false;
  let isLoading = false;
  let delayed: number[] = [];

  // Reports name the page on which the visitor arrived, even after a refresh.
  const arrival: Fields = {
    isLoaded: true,
    pageTitle: document.title,
    pageUrl: visit.url,
    referrer: document.referrer,
    userAgent: navigator.userAgent,
  };
  const readFacts = () => {
    analytics = {
      ...arrival,
      ...host.facts(),
    };
    const own = pageIdOf(page) || analytics.pageId;
    analytics.pageId = own;
  };
  readFacts();
  const place: CtaPlace = {
    analytics: () => analytics,
    api: host.api,
    gates,
    portalId,
    sites: host.sites,
    visit: () => visit,
  };
  const tracking = createCtaTracking({
    configs,
    isLoaded: () => isLoaded,
    place,
  });
  const count = (key: Parameters<typeof countCta>[1]) => {
    if (!signal.aborted) {
      countCta(host.region, key);
    }
  };
  const broadcast = (id: number, message: CtaMessage) => {
    for (const frame of frames.get(id) ?? []) {
      frame.send(message);
    }
  };
  const register = (id: number, frame: CtaFrame) => {
    const group = frames.get(id) ?? new Set();
    frames.set(id, group.add(frame));
    return () => group.delete(frame);
  };
  const tell = (event: CtaEvent, detail: Fields) => {
    for (const listener of listeners.get(event) ?? []) {
      listener(detail);
    }
    window.postMessage(
      {
        data: detail,
        eventName: event,
        id: detail.id,
        type: "hsCallsToActionCallback",
      },
      "/"
    );
  };
  const wasViewed = (id: number) => {
    viewed.add(id);
    if (!visit.isPreview) {
      tracking.viewed(id);
    }
    for (const report of formReports.get(id) ?? []) {
      host.track(report);
    }
    formReports.delete(id);
    tell("onCallToActionViewed", { id });
  };
  const restAfterUse = (id: number) => {
    const config = configs.get(id);
    if (config && !visit.isPreview && !isEmbedded(config)) {
      frequencies.rest(config, id);
    }
  };
  const media = followMedia(signal, (id, stylesheets) =>
    broadcast(id, {
      payload: { stylesheets },
      type: "RECEIVE_FILTERED_STYLESHEETS",
    })
  );

  const navigate = (id: number, address: string, isNewTab: boolean) =>
    openAddress(
      // The frame may have written the visitor into the address before a refusal.
      redirectAddress(
        signal.aborted ? withoutVisitor(address) : address,
        configs.get(id),
        {
          hutk: signal.aborted ? undefined : analytics.hutk,
          language: fieldsOf(page.hsVars).language,
        }
      ),
      isNewTab
    );
  const report = (id: number, command: Value[]) => {
    if (formViews.has(String(command[0])) && !viewed.has(id)) {
      formReports.set(id, [...(formReports.get(id) ?? []), command]);
    } else {
      host.track(command);
    }
  };
  const reactions = new Map<string, (id: number, detail: Fields) => void>();
  const hear = (type: string, detail: Fields) => {
    const id = Number(detail.id);
    const event = names.get(type);
    reactions.get(type)?.(id, detail);
    if (event) {
      tell(
        event,
        event === "onCallToActionMeetingBooked" ? { id: detail.id } : detail
      );
    }
  };

  const overlays = createOverlays({
    broadcast,
    closed: restAfterUse,
    configs,
    frequencies,
    hear,
    isTrusted: (event) =>
      host.isTrusted(event) ||
      [...frames.values()].some((group) =>
        [...group].some(
          ({ element: { contentWindow } }) =>
            contentWindow !== null && contentWindow === event.source
        )
      ),
    page,
    place,
    register,
    signal,
    triggered(id: number, trigger: CtaTrigger) {
      if (trigger === "mobile-exit-intent") {
        count("mobile-exit-intent-triggered");
        mobileExits.add(id);
      }
    },
    viewed: wasViewed,
  });
  const embeds = createEmbeds({
    configs,
    hear,
    place,
    register,
    signal,
    viewed: wasViewed,
  });
  const inlines = createInlines({
    configs,
    isHubSpotPage: () => isHubSpotPage(page),
    navigate,
    opened(id, from) {
      overlays.toggle(id);
      tracking.clicked(from, true);
    },
    place,
    rendered: () => count("inline-interactive-render-success"),
    replaced(ids) {
      host.replaced();
      tell("onCallToActionReplacedInlineHTML", { ids });
    },
    signal,
    viewed: wasViewed,
  });

  const showScheduled = () => {
    for (const id of scheduled) {
      const config = configs.get(id);
      const elements = wishes.get(id)?.elements ?? [];
      if (config && isEmbedded(config) && elements.length > 0) {
        scheduled.delete(id);
        if (config.isHTMLVersionOnly) {
          inlines.add(new Map([[id, [...elements]]]), true);
        } else {
          embeds.addRequested(id, elements);
        }
      }
    }
  };
  /** Prepare calls to action that visitors open with a button. */
  const createOthers = () => {
    for (const [id, config] of configs) {
      if (!hasAudience(config) && !isEmbedded(config) && !overlays.has(id)) {
        const isReplacing = replacing?.[0] === id;
        if (overlays.create(config, isReplacing) && scheduled.delete(id)) {
          void overlays.open(id, true);
        }
        broadcast(id, {
          payload: analytics,
          type: "HS_CTA_PARENT_RECEIVED_ANALYTICS",
        });
      }
    }
  };
  const showNew = (isFirst: boolean) => {
    if (visit.isPreview && configs.size === 1) {
      embeds.add(first.embeds);
      const [config] = configs.values();
      if (config && overlays.create(config)) {
        void overlays.open(idOf(config));
      }
      return;
    }
    if (isFirst) {
      const ranked = [...configs.values()]
        .filter((config) => hasAudience(config))
        .toSorted(
          (high, low) => Number(low.specificity) - Number(high.specificity)
        );
      for (const config of ranked) {
        overlays.prepare(config);
      }
      createOthers();
      overlays.lockScroll();
      return;
    }
    createOthers();
    if (replacing && configs.has(replacing[0])) {
      const [, from] = replacing;
      replacing = undefined;
      if (overlays.isDismissable(from)) {
        overlays.close(from);
      }
    }
  };
  const sendConfigs = () => {
    for (const [id, config] of configs) {
      broadcast(id, {
        payload: {
          gates: [...gates],
          hutk: analytics.hutk,
          pageId: pageIdOf(page),
          pageTitle: document.title,
          pageUrl: visit.url,
          portalId: Number(portalId),
          ...config,
        },
        type: "HS_SEND_CTA_CONFIG",
      });
    }
  };
  /** Tell every part about new settings. */
  const changed = (previous: number) => {
    if (configs.size > previous) {
      showNew(previous === 0);
    }
    showScheduled();
    embeds.applyStyles();
    inlines.createViews();
    if (configs.size !== previous) {
      // Calls to action that a refresh adds have no frame before the next task.
      later(signal, 0, sendConfigs);
    }
  };
  const countConfigs = () =>
    count(hasFailed ? "config-loaded-failure" : "config-loaded-success");
  const fetchConfigs = async (ids: readonly number[]) => {
    const more: Record<string, string> = {};
    if (visit.isScheduled) {
      more.previewScheduled = "true";
    }
    if (visit.isMobile) {
      more.isMobile = "true";
    }
    const { status, text } = await request({
      method: "GET",
      signal,
      url: apiAddress(place, "embed/combinedConfigs", ids, more),
    });
    if (signal.aborted) {
      return;
    }
    const answer =
      status >= 200 && status < 300 ? parseFields(text) : undefined;
    if (!answer) {
      hasFailed = true;
      count("config-loaded-failure");
      return;
    }
    const previous = configs.size;
    const audience = listOf(answer.sortedAudienceConfigs).filter(isFields);
    for (const config of audience) {
      configs.set(idOf(config), config);
    }
    for (const config of listOf(answer.requestedConfigs).filter(isFields)) {
      if (!configs.has(idOf(config))) {
        configs.set(idOf(config), config);
      }
    }
    for (const gate of listOf(answer.gates)) {
      gates.add(String(gate));
    }
    const wasLoaded = isLoaded;
    isLoaded = true;
    countConfigs();
    changed(previous);
    if (!wasLoaded && !visit.isPreview) {
      tracking.flush();
    }
    return audience;
  };
  const fetchMissing = (ids: readonly number[]) => {
    if (isLoading) {
      delayed.push(...ids);
      return;
    }
    const missing = ids.filter((id) => !configs.has(id));
    if (missing.length > 0) {
      void fetchConfigs(missing);
    }
  };
  const schedule = (id: number) => {
    scheduled.add(id);
    showScheduled();
    fetchMissing([id]);
  };

  /** Follow the messages of every frame. */
  const answers: [string, (id: number, detail: Fields) => void][] = [
    [
      "HS_CTA_CLOSE_INTERACTIVE",
      (id) => {
        count("interactive-closed");
        if (!visit.isPreview) {
          tracking.closed(id);
        }
      },
    ],
    [
      "HS_CTA_FORM_SUBMITTED",
      (id) => {
        if (
          configs.get(id)?.shouldCloseOnFormSubmission &&
          overlays.isDismissable(id)
        ) {
          overlays.close(id);
        }
      },
    ],
    [
      "HS_CTA_MEETINGS_BOOKING_SUCCESS",
      (id) => {
        if (!visit.isPreview) {
          tracking.clicked(id, true);
        }
      },
    ],
    [
      "HS_CTA_NAVIGATE_PAGE",
      (id, { openNewTab, url }) => {
        const address = textOf(url) ?? "";
        const isSamePage =
          address.replace(/#.*$/u, "") === location.href.replace(/#.*$/u, "");
        if (
          !openNewTab &&
          !isSamePage &&
          closing.has(portalId) &&
          overlays.isDismissable(id)
        ) {
          overlays.close(id);
        }
        restAfterUse(id);
        count("interactive-navigated");
        if (mobileExits.has(id)) {
          count("mobile-exit-intent-converted");
        }
        const wish = wishes.get(id);
        wish?.onNavigate?.();
        // The page may have refused in onNavigate().
        if (!visit.isPreview && !signal.aborted) {
          tracking.clicked(id);
        }
        // The frame opens new tabs by itself.
        if (!openNewTab && address) {
          navigate(id, address, wish?.openInNewTab ?? false);
        }
      },
    ],
    [
      "HS_CTA_PROXY_ANALYTICS",
      (id, detail) => report(id, listOf(detail.analytics)),
    ],
    [
      "HS_CTA_STARTED",
      (id, { contentId }) => {
        broadcast(id, {
          payload: analytics,
          type: "HS_CTA_PARENT_RECEIVED_ANALYTICS",
        });
        const config = configs.get(id);
        if (config && kindOf(config) === "MODAL") {
          page._registerAvailablePopup?.("hsCta", "POP_OVER");
        }
        count("interactive-shown");
        if (contentId) {
          tracking.started(id, String(contentId));
        }
        wishes.get(id)?.resolve(null);
      },
    ],
    [
      "HS_CTA_TRIGGER_CTA",
      (id, { triggerCTA }) => {
        const wanted = Number(triggerCTA);
        if (overlays.has(id) && overlays.isDismissable(id)) {
          if (overlays.has(wanted)) {
            overlays.close(id);
          } else {
            replacing = [wanted, id];
          }
        }
        if (overlays.has(wanted)) {
          overlays.toggle(wanted);
        } else if (!scheduled.has(wanted)) {
          schedule(wanted);
        }
        tracking.clicked(id, true);
      },
    ],
    [
      "SEND_STYLESHEETS",
      (id, { stylesheetsHtml }) => media(id, fieldsOf(stylesheetsHtml)),
    ],
  ];
  for (const [type, answer] of answers) {
    reactions.set(type, answer);
  }

  const update = async () => {
    visit = readVisitOf();
    readFacts();
    if (isLoaded || hasFailed) {
      // HubSpot counts the known settings again when it asks for new ones.
      countConfigs();
    }
    const audience = await fetchConfigs([]);
    if (audience) {
      overlays.refresh(audience);
    }
  };
  const refresh = calmly(signal, () => {
    void quietly(update());
  });
  const scan = calmly(signal, () => {
    if (visit.isPreview) {
      return;
    }
    scanner.forget([
      ...overlays.removeLostButtons(),
      ...embeds.removeLost(),
      ...inlines.removeLost(),
    ]);
    const found = scanner.scan(true);
    overlays.addButtons(found.buttons);
    embeds.add(found.embeds);
    inlines.add(found.inlines, true);
    if (found.ids.length > 0) {
      fetchMissing(found.ids);
    }
  });
  const api: CallsToAction = {
    close(id) {
      if (!signal.aborted) {
        overlays.close(id);
      }
    },
    closeAll() {
      if (!signal.aborted) {
        overlays.closeAll();
      }
    },
    off(event) {
      listeners.delete(event);
    },
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    refresh,
    scan,
  };
  const loadCta = async (wanted: CtaRequest) => {
    const { contentId, options } = wanted ?? {};
    const id = numberOf(contentId);
    if (!id || !options) {
      throw new Error("Invalid options");
    }
    if (signal.aborted) {
      return null;
    }
    const { elementToEmbed, onNavigate, openInNewTab } = options;
    const elements =
      elementToEmbed instanceof HTMLElement
        ? [elementToEmbed]
        : (elementToEmbed ?? []);
    const { promise, resolve } = Promise.withResolvers<null>();
    wishes.set(id, { elements, onNavigate, openInNewTab, resolve });
    schedule(id);
    return await promise;
  };

  const start = async () => {
    isLoading = true;
    await fetchConfigs(
      visit.previewId === undefined ? first.ids : [visit.previewId]
    );
    isLoading = false;
    const ids = delayed;
    delayed = [];
    fetchMissing(ids);
  };
  void quietly(start());
  if (!visit.isPreview) {
    embeds.add(first.embeds);
  }
  inlines.add(first.inlines);
  if (!visit.isPreview) {
    inlines.decorate();
  }
  overlays.addButtons(first.buttons);
  if (reloading.has(portalId)) {
    window.addEventListener(
      "pageshow",
      ({ persisted }) => {
        if (persisted && configs.size > 0) {
          location.reload();
        }
      },
      { signal }
    );
  }
  return { api, loadCta };
};

/** Show the calls to action of an account, until the signal aborts. */
export const startCallsToAction = async (
  host: CtaHost,
  signal: AbortSignal
) => {
  const { page } = host;
  const isOff = ["CALLS_TO_ACTION", "CTAS", "LEADFLOW"].some((name) =>
    page.disabledHsPopups?.includes(name)
  );
  if (isOff || page.hsInEditor || page.hubspot_web_interactives_running) {
    return;
  }
  const restore = [
    exposeGlobal(page, "hubspot_web_interactives_running", true),
  ];
  signal.addEventListener(
    "abort",
    () => {
      for (const undo of restore) {
        undo();
      }
    },
    { once: true }
  );
  const frequencies = await loadFrequencies(signal);
  if (signal.aborted) {
    return;
  }
  const { api, loadCta } = begin(host, frequencies, signal);
  restore.push(
    exposeGlobal(page, "__PRIVATE__HubspotCtaClient", { loadCta }),
    exposeGlobal(page, "HubSpotCallsToActions", api)
  );
  page.hsCtasOnReady ??= [];
  runReady(page.hsCtasOnReady, signal);
  page.hsCallsToActionsReady ??= [];
  runReady(page.hsCallsToActionsReady, signal);
};
