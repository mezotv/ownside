import { isCallable } from "@ownside/core/callable";
import { every } from "@ownside/core/client";
import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createActivityMap } from "./activity-map.js";
import { isWebAddress } from "./page-safety.js";
import { enroll, namedMembers } from "./page.js";
import type { Page } from "./page.js";
import { connectContainer } from "./tag-container.js";
import { createClicks } from "./tracker-clicks.js";
import { trackerCookies } from "./tracker-cookies.js";
import { createDelivery } from "./tracker-delivery.js";
import { createLinks } from "./tracker-links.js";
import {
  configuration,
  isCleared,
  isMomentary,
  variables,
} from "./tracker-names.js";
import {
  destinationsOf,
  fieldsIn,
  fillMarks,
  selection,
  trackerQuery,
} from "./tracker-query.js";
import {
  clockText,
  escapeText,
  fallbackVisitorId,
  queryParameter,
  randomInteger,
  shortenReferrer,
  unescapeText,
  zonedText,
} from "./tracker-text.js";
import { namesIn, textIn } from "./tracker-types.js";
import type {
  Member,
  ModuleFactory,
  ModuleListener,
  Overrides,
  Postback,
  RequestListener,
  Tracker,
  TrackerModule,
} from "./tracker-types.js";

export const trackerVersion = "2.27.0";
const hintNames = [
  "architecture",
  "bitness",
  "model",
  "platformVersion",
  "wow64",
];
const names = [...variables, ...configuration];
interface HintSource {
  getHighEntropyValues: (names: string[]) => Promise<Fields>;
}

/** The outermost window that this script may read. Its referrer is the real one. */
const outermost = (host: Window) => {
  let current: Window = host;
  try {
    while (
      current.parent !== current &&
      current.parent.location.host === host.location.host
    ) {
      current = current.parent;
    }
  } catch {
    // Another origin embeds this page.
  }
  return current;
};

const serverOf = (tracker: Tracker) => {
  if (tracker.trackingServer) {
    return textIn(
      (tracker.ssl && tracker.trackingServerSecure) || tracker.trackingServer
    );
  }
  const center = textIn(tracker.dc).toLowerCase() || "d1";
  const namespace =
    textIn(tracker.visitorNamespace) ||
    (namesIn(tracker.account)[0] ?? "").replaceAll(/[^\da-z]/giu, "");
  const host = new Map([
    ["d1", "112"],
    ["d2", "122"],
  ]).get(center);
  return `${namespace}.${host ?? center}.2o7.net`;
};

const visible = () => {
  const { visibilityState } = document;
  // Browsers report "prerender" only in older versions, and `prerendering` now.
  return String(visibilityState) !== "prerender";
};

type Pending = () => void;

/** Create the object that existing implementations call `s`. */
export const createTracker = (
  page: Page,
  account: string,
  factories: ReadonlyMap<string, ModuleFactory> = new Map()
): Tracker => {
  const { host, later, signal } = page;
  const settings: Partial<Tracker> = {
    _c: "s_c",
    account: "",
    // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- Requests carry this spelling.
    charSet: "UTF-8",
    collectHighEntropyUserAgentHints: false,
    contextData: {},
    linkDownloadFileTypes:
      "exe,zip,wav,mp3,mov,mpg,avi,wmv,pdf,doc,docx,xls,xlsx,ppt,pptx",
    offlineThrottleDelay: 0,
    ssl: host.location.protocol.toLowerCase().includes("https"),
    storageFilename: "AppMeasurement.requests",
    tagContainerMarker: "",
    usePostbacks: 0,
    version: trackerVersion,
    writeSecureCookies: false,
  };
  // SAFETY: Object.assign() below adds the methods before this function returns.
  const tracker = settings as Tracker;
  const modules = new Map<string, TrackerModule>();
  const images = new Map<string, HTMLImageElement>();
  const before: [RequestListener, Value[]][] = [];
  const after: [RequestListener, Value[]][] = [];
  const waiting: Pending[] = [];
  let stopPolling: (() => void) | undefined;
  let measured = false;
  let referred = false;
  let heldReferrer: Member;
  let askVisitor = true;
  let visitorBusy = false;
  let hintsBusy = false;
  let modulesReady = false;
  let modulesAsked = false;
  let permissions: "none" | "asked" | "known" = "none";
  let destinationsSent = 0;
  let container = "";

  const run = (listeners: [RequestListener, Value[]][], address: string) => {
    for (const [listener, args] of listeners) {
      try {
        listener(address, ...args);
      } catch (error) {
        if (tracker.debugTracking) {
          tracker.log(String(error));
        }
      }
    }
  };
  const cookies = trackerCookies(page, tracker);
  const links = createLinks(host, tracker, cookies);
  const clicks = createClicks(page, tracker);
  const delivery = createDelivery(page, tracker, {
    finished: () => clicks.release(),
    received: (data) => tracker.doPostbacks(data),
    sent: (address) => run(after, address),
  });

  const register =
    (list: [RequestListener, Value[]][], name: string) =>
    (answer: RequestListener, ...args: Value[]) => {
      if (isCallable(answer)) {
        list.push([answer, args]);
      } else if (tracker.debugTracking) {
        tracker.log(`Warning, Non function type passed to ${name}`);
      }
    };
  const visitor = () =>
    tracker.visitor?.isAllowed() ? tracker.visitor : undefined;
  const approved = (category: string) => {
    const optIn = host.adobe?.optIn;
    return !optIn || optIn.isApproved(category);
  };
  const askModules = (step: "_d" | "_g" | "_t") => {
    let answer = false;
    for (const module of modules.values()) {
      answer = Boolean(module[step]?.()) || answer;
      if (answer) {
        return true;
      }
    }
    return false;
  };

  const flushWaiting = () => {
    if (signal.aborted || !tracker.isReadyToTrack()) {
      return;
    }
    stopPolling?.();
    stopPolling = undefined;
    while (waiting.length) {
      waiting.shift()?.();
    }
  };
  const hold = (task: Pending) => {
    if (signal.aborted) {
      return;
    }
    waiting.push(task);
    stopPolling ??= every(signal, 100, flushWaiting);
  };

  const permitted = () => {
    const optIn = host.adobe?.optIn;
    if (!optIn) {
      return true;
    }
    if (permissions === "none") {
      permissions = "asked";
      optIn.fetchPermissions(() => {
        permissions = "known";
      }, true);
      return false;
    }
    return permissions === "known" && optIn.isApproved("aa");
  };
  const visitorKnown = () => {
    const service = visitor();
    if (!service?.getVisitorValues) {
      return true;
    }
    if (askVisitor) {
      askVisitor = false;
      if (!visitorBusy) {
        visitorBusy = true;
        service.getVisitorValues((values) => {
          tracker.marketingCloudVisitorID = values.MCMID;
          tracker.visitorOptedOut = values.MCOPTOUT;
          tracker.analyticsVisitorID = values.MCAID;
          tracker.audienceManagerLocationHint = values.MCAAMLH;
          tracker.audienceManagerBlob = values.MCAAMB;
          visitorBusy = false;
          flushWaiting();
        });
      }
    }
    return !visitorBusy;
  };
  const delayReady = () => {
    modulesReady = !askModules("_d") || modulesReady;
    flushWaiting();
  };
  const modulesKnown = () => {
    if (modulesReady) {
      return true;
    }
    if (!modulesAsked) {
      modulesAsked = true;
      if (!askModules("_d")) {
        modulesReady = true;
        return true;
      }
      tracker.maxDelay ||= 250;
      later(Number(tracker.maxDelay), () => {
        modulesReady = true;
        flushWaiting();
      });
    }
    return false;
  };
  const collectHints = async (source: HintSource) => {
    try {
      const values = await source.getHighEntropyValues(hintNames);
      tracker.clientHints = Object.fromEntries(
        hintNames.flatMap((name) =>
          name in values ? [[name, values[name]]] : []
        )
      );
    } catch {
      tracker.clientHints = {};
    }
  };
  const hintsKnown = () => {
    if (hintsBusy || tracker.clientHints) {
      return Boolean(tracker.clientHints);
    }
    // SAFETY: Only Chromium has this member.
    const { userAgentData } = navigator as Navigator & {
      userAgentData?: HintSource;
    };
    if (tracker.collectHighEntropyUserAgentHints && userAgentData) {
      hintsBusy = true;
      page.track(collectHints(userAgentData));
      return false;
    }
    tracker.clientHints = {};
    return true;
  };

  const measure = () => {
    if (measured) {
      return;
    }
    measured = true;
    const { height, pixelDepth, width } = host.screen;
    Object.assign(tracker, {
      browserHeight: host.innerHeight,
      browserWidth: host.innerWidth,
      colorDepth: pixelDepth,
      connectionType: "",
      cookiesEnabled: cookies.write("s_cc", "true", 0) ? "Y" : "N",
      homepage: "",
      javaEnabled: "N",
      javascriptVersion: "1.6",
      resolution: `${width}x${height}`,
    });
  };
  /** Keep the same share of visitors for every request. */
  const sampled = () => {
    const share = Number(tracker.visitorSampling) * 100;
    if (!share) {
      return true;
    }
    const group = textIn(tracker.visitorSamplingGroup);
    const name = `s_vsn_${tracker.visitorNamespace || tracker.account}${group ? `_${group}` : ""}`;
    let place = Number(cookies.read(name));
    if (!place) {
      place = randomInteger(1e13);
      if (!cookies.write(name, place)) {
        return false;
      }
    }
    return place % 10_000 <= share;
  };
  const fallbackId = () => {
    const known = cookies.read("s_fid");
    const id = known.includes("-") ? known : fallbackVisitorId();
    return cookies.write("s_fid", id, 1) ? id : 0;
  };

  /** Put other values in place and return what was there. */
  const swap = (given: Overrides, merge = false) => {
    const saved: Overrides = {};
    for (const name of names) {
      const value = given[name];
      if (!value && !given[`!${name}`]) {
        continue;
      }
      const current = tracker[name];
      if (merge && (name === "contextData" || name === "retrieveLightData")) {
        const target = fieldsIn(value);
        for (const [key, item] of Object.entries(fieldsIn(current) ?? {})) {
          if (target && !target[key]) {
            target[key] = item;
          }
        }
      }
      if (!current) {
        saved[`!${name}`] = 1;
      }
      saved[name] = current;
      tracker[name] = value;
    }
    return saved;
  };
  const snapshot = () => {
    const copy: Overrides = {};
    for (const name of names) {
      const value = tracker[name];
      if (value) {
        copy[name] = value;
      } else if (isMomentary(name)) {
        copy[`!${name}`] = 1;
      }
    }
    return copy;
  };
  const reset = () => {
    for (const name of [
      "abort",
      "clickObject",
      "lightProfileID",
      "linkName",
      "linkObject",
      "linkType",
      "linkURL",
      "pageURLRest",
      "pe",
      "pev1",
      "pev2",
      "pev3",
      "referrer",
      "supplementalDataID",
      "timestamp",
      "useBeacon",
    ]) {
      tracker[name] = 0;
    }
    host.s_objectID = 0;
    links.reset();
  };

  const addressPrefix = () =>
    [
      `http${tracker.ssl ? "s" : ""}://${serverOf(tracker)}/b/ss/${tracker.account}/`,
      tracker.mobile ? "5." : "",
      delivery.postbacks ? "10" : "1",
      `/JS-${tracker.version}`,
      container ? "T" : "",
      tracker.tagContainerMarker ? `-${tracker.tagContainerMarker}` : "",
    ].join("");
  const describePage = (date: Date) => {
    if (tracker.trackOffline && !tracker.timestamp) {
      tracker.timestamp = Math.floor(date.getTime() / 1000);
    }
    tracker.pageURL ||= host.location.href;
    if (!tracker.referrer && !referred) {
      const given = queryParameter(
        "adobe_mc_ref",
        textIn(tracker.pageURL),
        "&",
        true
      );
      // An empty parameter says that there is no referrer.
      tracker.referrer =
        given === undefined ? "" : given || outermost(host).document.referrer;
    }
    referred = true;
    tracker.referrer ||= heldReferrer;
    heldReferrer = 0;
    tracker.referrer = shortenReferrer(textIn(tracker.referrer));
    askModules("_g");
  };
  const withoutOrganization = () => {
    const service = visitor();
    return service
      ? {
          getCustomerIDs: () => service.getCustomerIDs?.() ?? {},
          isAllowed: () => true,
        }
      : undefined;
  };

  const build = (date: Date) => {
    const service = visitor();
    if (
      service?.getSupplementalDataID &&
      approved("target") &&
      !tracker.supplementalDataID
    ) {
      tracker.supplementalDataID = service.getSupplementalDataID(
        `AppMeasurement:${tracker._in}`,
        !tracker.expectSupplementalData
      );
    }
    if (!approved("aam")) {
      tracker.contextData["cm.ssf"] = 1;
    }
    measure();
    if (tracker.writeSecureCookies && !tracker.ssl) {
      tracker.contextData.excCodes = [1];
    }
    const query = trackerQuery(tracker, {
      activity: links.activity,
      lastResponse: delivery.takeLastResponse(),
      visitor: service && approved("ecid") ? service : withoutOrganization(),
    });
    const place = `s${Math.floor(date.getTime() / 10_800_000) % 10}${randomInteger(1e13)}`;
    const answer = delivery.postbacks
      ? `callback=s_c_il[${tracker._in}].doPostbacks&et=1&`
      : "";
    return `${addressPrefix()}/${place}?AQB=1&ndh=1&pf=1&${answer}t=${escapeText(clockText(date))}${query}&AQE=1`;
  };
  const collect = (overrides?: Overrides) => {
    if (signal.aborted) {
      return;
    }
    const date = new Date();
    const saved = overrides && swap(overrides);
    if (sampled() && !tracker.visitorOptedOut) {
      if (!(tracker.marketingCloudVisitorID || tracker.analyticsVisitorID)) {
        tracker.fid = fallbackId();
      }
      links.resolve();
      if (tracker.usePlugins && isCallable(tracker.doPlugins)) {
        tracker.doPlugins(tracker);
      }
      if (tracker.account) {
        if (!tracker.abort) {
          describePage(date);
        }
        if (links.describe()) {
          const address = build(date);
          run(before, address);
          delivery.push(address);
          clicks.started();
          askModules("_t");
          tracker.referrer = "";
          if (tracker.contextData.excCodes) {
            tracker.contextData.excCodes = 0;
          }
        }
      }
    }
    if (tracker.referrer) {
      heldReferrer = tracker.referrer;
    }
    reset();
    if (saved) {
      swap(saved);
    }
  };
  const track = (overrides?: Overrides, given?: Overrides) => {
    if (signal.aborted) {
      return;
    }
    if (given) {
      swap(given, true);
    }
    askVisitor = true;
    if (tracker.isReadyToTrack() && !waiting.length) {
      collect(overrides);
      return;
    }
    const remembered = { ...snapshot(), ...overrides };
    hold(() => collect(remembered));
    reset();
    if (waiting.length > 1) {
      flushWaiting();
    }
  };
  const setAccount = (value: string) => {
    tracker.account = value;
    tracker.allAccounts = tracker.allAccounts
      ? [...new Set([...tracker.allAccounts, ...namesIn(value)])].toSorted()
      : namesIn(value);
  };
  const loadModule = (name: string, onLoad?: ModuleListener) => {
    let module = modules.get(name);
    if (!module) {
      // SAFETY: Module scripts on the page define constructors under this name.
      const custom = namedMembers(host)[`AppMeasurement_Module_${name}`] as
        | (new (tracker: Tracker) => TrackerModule)
        | undefined;
      const factory = factories.get(name);
      module =
        custom && !factory ? new custom(tracker) : (factory?.(tracker) ?? {});
      modules.set(name, module);
      tracker[name] = module;
      let listener: ModuleListener | undefined;
      const loaded = module;
      Object.defineProperty(module, "onLoad", {
        configurable: true,
        get: () => listener,
        set: (value: ModuleListener) => {
          listener = value;
          value(tracker, loaded);
        },
      });
    }
    if (onLoad) {
      tracker[`${name}_onLoad`] = onLoad;
      onLoad(tracker, module);
    }
  };
  const trackLink: Tracker["trackLink"] = (
    link,
    type,
    name,
    overrides,
    done
  ) => {
    tracker.linkObject = link;
    tracker.linkType = type;
    tracker.linkName = name;
    if (done) {
      tracker.bodyClickTarget = link instanceof Element ? link : 0;
      tracker.bodyClickFunction = done;
    }
    track(overrides);
  };
  /** Request the destinations that a response names. */
  const doPostbacks = (data: Postback) => {
    if (signal.aborted || !fieldsIn(data)) {
      return;
    }
    for (const destination of destinationsOf(data)) {
      if (isText(destination.c) && textIn(destination.id).startsWith("aa.")) {
        destination.c = fillMarks(destination.c, () => zonedText(new Date()));
      }
    }
    if (tracker.AudienceManagement?.isReady()) {
      tracker.AudienceManagement.passData(data);
      return;
    }
    for (const { c: address, id } of destinationsOf(data)) {
      if (
        isText(address) &&
        isWebAddress(address) &&
        isText(id) &&
        id.startsWith("aa.")
      ) {
        const image = new Image();
        image.src = address;
        images.set(id, image);
        destinationsSent += 1;
      }
    }
  };

  const methods: Partial<Tracker> = {
    Util: {
      cookieRead: (name) => cookies.read(name),
      cookieWrite: (name, value, lifetime) =>
        cookies.write(name, value, lifetime),
      getIeVersion: () => null,
      getQueryParam: (name, address, delimiter, distinguishMissing) =>
        queryParameter(
          name,
          address || textIn(tracker.pageURL) || host.location.href,
          delimiter || "&",
          distinguishMissing
        ),
      urlDecode: (text) => unescapeText(text),
      urlEncode: (text) => escapeText(text),
    },
    bufferRequests: (on = true) => delivery.buffer(on),
    c_r: (name) => cookies.read(name),
    c_w: (name, value, lifetime) => cookies.write(name, value, lifetime),
    callbackWhenReadyToTrack: (context, answer, args = []) =>
      hold(() => answer.apply(context, args)),
    clearVars() {
      for (const name of names) {
        if (isCleared(name)) {
          tracker[name] = undefined;
        }
      }
    },
    cookieRead: (name) => cookies.read(name),
    cookieWrite: (name, value, lifetime) =>
      cookies.write(name, value, lifetime),
    delayReady,
    doPostbacks,
    escape: (text) => (text ? escapeText(text) : text),
    forceOffline: () => delivery.offline(true),
    forceOnline: () => delivery.offline(false),
    foreachVar(answer, wanted) {
      const { allowed, names: selected } = selection(tracker);
      const only = wanted ? new Set(namesIn(wanted)) : undefined;
      for (const name of selected) {
        const value = tracker[name];
        if (
          value &&
          (!allowed || allowed.has(name)) &&
          (!only || only.has(name))
        ) {
          answer(name, value);
        }
      }
    },
    isReadyToTrack() {
      if (!visible() || !permitted()) {
        return false;
      }
      const ready = [visitorKnown(), modulesKnown(), hintsKnown()];
      return ready.every(Boolean);
    },
    loadModule,
    log: (message) => {
      console.log(message);
    },
    registerPostTrackCallback: register(after, "registerPostTrackCallback"),
    registerPreTrackCallback: register(before, "registerPreTrackCallback"),
    replace: (text, search, replacement) =>
      text ? text.split(search).join(replacement) : text,
    sa: setAccount,
    setAccount,
    setTagContainer(name) {
      container = name;
      connectContainer(tracker, name, (given) => swap(given, true));
    },
    t: track,
    tl: trackLink,
    track,
    trackLight(profile, storeForSeconds, incrementBy, overrides) {
      tracker.lightProfileID = profile;
      tracker.lightStoreForSeconds = storeForSeconds;
      tracker.lightIncrementBy = incrementBy;
      track(overrides);
    },
    trackLink,
    unescape: (text) => (text ? unescapeText(text) : text),
  };
  Object.assign(tracker, methods);
  enroll(page, tracker);
  setAccount(account);
  clicks.start(() => delivery.pending);
  const activityMap = createActivityMap(page, tracker);
  modules.set("ActivityMap", activityMap);
  tracker.ActivityMap = activityMap;
  page.undo(() => images.clear());
  return tracker;
};

/** Find an existing tracker for a report suite, or create one. */
export const trackerFor = (
  page: Page,
  account: string,
  create: (account: string) => Tracker
) => {
  const wanted = namesIn(account);
  // SAFETY: The class name marks members that are trackers.
  const existing = (page.host.s_c_il ?? []).find((item) => {
    // SAFETY: Other members lack the account that is compared here.
    const tracker = item as Tracker | undefined;
    return (
      tracker?._c === "s_c" &&
      (tracker.account === account ||
        tracker.allAccounts?.some((name) => wanted.includes(name)))
    );
  }) as Tracker | undefined;
  if (existing) {
    existing.setAccount(account);
    return existing;
  }
  return create(account);
};
