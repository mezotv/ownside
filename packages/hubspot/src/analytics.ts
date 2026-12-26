import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isPresent } from "@ownside/core/values";

import {
  isBlank,
  matchesAddress,
  withParameter,
  writeQuery,
} from "./analytics-address.js";
import type { Parameters } from "./analytics-address.js";
import { moduleOf } from "./analytics-clicks.js";
import {
  analyticsCookies,
  day,
  domainHash,
  knownDomain,
} from "./analytics-cookies.js";
import {
  canonicalLink,
  clientParameters,
  linkParameters,
  pageParameters,
} from "./analytics-page.js";
import type {
  FirstAddress,
  LinkParameters,
  PageState,
} from "./analytics-page.js";
import {
  createVisit,
  createVisitor,
  forgetVisitor,
  oldVisitorId,
  readVisit,
  readVisitor,
  savedVisitor,
} from "./analytics-visit.js";
import type { Visit, Visitor } from "./analytics-visit.js";
import { createLinkRecord } from "./link-record.js";
import type { ConsentCategories } from "./privacy-consent.js";
import type { PrivacyMethods } from "./privacy.js";
import { findElements } from "./selector-search.js";

export interface BehavioralEvent {
  /** The internal name of the event, such as `pe12345_signed_up`. */
  name: string;
  properties?: Fields;
}
export interface FormActivity {
  formType?: number | string;
  formVariantId?: string;
  fvi?: string;
  leadFlowId?: string;
  lfi?: string;
}
export interface AudioActivity {
  duration?: number;
  episodeId?: number | string;
  eventPhase?: string;
  fileId?: number | string;
  moduleType?: string;
  playSessionId?: string;
  showId?: number | string;
}
export interface ClickOptions {
  trackingConfigId?: string;
  /** Only pages whose address matches. `*` stands for anything. */
  url?: string;
}
export interface SurveyActivity {
  surveyId?: number | string;
  surveyType?: number | string;
}
export type CookieListener = (
  visitor: string | null,
  visit: string | null,
  fingerprint: string | null
) => void;

export interface AnalyticsHost {
  /** An ID of the browser, once it is known. */
  fingerprint: () => string | undefined;
  first: () => FirstAddress;
  /** Whether requests may leave at this moment. */
  isAllowed: () => boolean;
  /** Whether a refusal leaves the cookies of earlier visits alone. */
  keepsCookies: () => boolean;
  /** Notes for HubSpot's support staff. */
  notes?: {
    sent: (kind: Value, address: string) => void;
    trace: (code: number) => void;
  };
  /** Campaign parameters that were missing from the address at the start. */
  recovered: () => number | undefined;
  privacy: Pick<
    PrivacyMethods,
    | "addPrivacyConsentListener"
    | "addPrivacySettingsListener"
    | "revokeCookieConsent"
  >;
  signal: AbortSignal;
  /** The visitor ID that the page may set or read. */
  token: { get: () => string | undefined; set: (id: string) => void };
  trackingDomain: string;
  oldVisitorId: () => string | undefined;
}

interface PrivacyState {
  active: boolean;
  hideDecline: boolean;
  mode: string;
}
interface TrackerConsent {
  allowed: boolean;
  categories: ConsentCategories;
}
interface ClickRule {
  eventId: string;
  handle: (event: Event) => void;
  options: ClickOptions;
  selector: string;
}
const isActivity = (
  value: FormActivity | string | undefined
): value is FormActivity => value instanceof Object;
const optOutCookie = "__hs_do_not_track";
const defaultHost = "track.hubspot.com";
const permits = ({ allowed, categories }: TrackerConsent) =>
  allowed || categories.analytics;
const eventText = (value: Value) => (isBlank(value) ? "" : value);
const imageOf = (address: string) => {
  const image = new Image(1, 1);
  image.src = address;
};

/** HubSpot's tracker: visitors, page views, events and links between sites. */
export const createTracker = (host: AnalyticsHost) => {
  const cookies = analyticsCookies();
  const page: PageState = {};
  const gates = new Set<string>();
  const rules: ClickRule[] = [];
  const contentListeners: ((value: Fields) => void)[] = [];
  const typeListeners: ((value: string) => void)[] = [];
  const cookieListeners: CookieListener[] = [];
  const pageListeners: ((value: number | string) => void)[] = [];
  const tokenListeners: ((value: string) => void)[] = [];
  let { trackingDomain } = host;
  let portalId: number | string | undefined;
  let visitor: Visitor | undefined;
  let visit: Visit | undefined;
  let identity: Fields | undefined;
  let consent: TrackerConsent | undefined;
  let settings: PrivacyState | undefined;
  let hasCookies = false;
  let hasReset = false;
  let isEnabled = true;
  let isLimited = false;
  let isLinking = false;
  let hasCheckedLink = false;
  let hasSentRecovery = false;
  let isDebug = false;
  let isMuted = false;
  const links = createLinkRecord();

  const trace = (code: number) => host.notes?.trace(code);
  const isChatty = () =>
    isDebug ||
    location.hash.includes("#hsdbg") ||
    cookies.get("hs_dbg") === "1";
  const debugLog: Value[] = [];
  const log = (...values: Value[]) => {
    if (isChatty()) {
      console.log(...values);
      if (location.hash.includes("#hsdbg")) {
        debugLog.push(...values);
      }
      cookies.set("hs_dbg", "1");
    }
  };
  const mayReport = () => !isMuted && host.isAllowed();
  const reportError = (
    {
      lineNumber,
      message,
      name,
      stack,
    }: Partial<Error> & { lineNumber?: Value },
    target = defaultHost
  ) => {
    if (!mayReport()) {
      return;
    }
    const isPlain = !name || name === "FingerprintCheck";
    const values: [string, Value][] = [
      ["w", Date.now()],
      ["m", isPlain ? message : `${name}: ${message}`],
      ["j", 1.1],
    ];
    if (name) {
      values.push(["n", name]);
    }
    if (isPresent(lineNumber)) {
      values.push(["l", lineNumber]);
    }
    values.push(["x", stack ?? ""]);
    imageOf(`https://${target}/__pto.gif?${writeQuery(values)}`);
  };
  const reportText = (message: string) =>
    reportError({ message }, trackingDomain);
  const optedOut = () => cookies.get(optOutCookie) === "yes";
  const isOptIn = () =>
    settings?.active === true &&
    (settings.mode === "OPT_IN" || settings.mode === "COOKIES_BY_CATEGORY");
  const gate = "AnalyticsTracking:FingerprintRequiresConsent";
  const mayUseFingerprint = () => {
    if (optedOut()) {
      return false;
    }
    return gates.has(gate) || isOptIn() ? consent?.allowed === true : true;
  };
  const fingerprint = () =>
    mayUseFingerprint() ? host.fingerprint() : undefined;
  const gatedFingerprint = () =>
    gates.has(gate) ? fingerprint() : host.fingerprint();

  /** Run a task on every choice that permits analytics. */
  const whenPermitted = (task: () => void) => {
    host.privacy.addPrivacyConsentListener((choice) => {
      if (permits(choice) && !host.signal.aborted) {
        task();
      }
    });
  };
  const userParameters = (): Parameters => {
    const values: Parameters = new Map<string, Value>([["cts", Date.now()]]);
    if (identity) {
      values.set(
        "i",
        writeQuery(
          Object.entries(identity).map(([name, value]) => [name, value || ""])
        )
      );
    }
    if (hasReset) {
      values.set("rv", 1);
    }
    if (visitor) {
      values.set("vi", visitor.id);
      values.set("nc", visitor.isNew);
    }
    // Cookies that outlast a refusal stay out of requests.
    const saved =
      consent?.allowed === false
        ? { visit: "", visitor: "" }
        : savedVisitor(cookies);
    if (!isBlank(saved.visitor)) {
      values.set("u", saved.visitor);
    }
    if (!isBlank(saved.visit)) {
      values.set("b", saved.visit);
    }
    if (!consent?.allowed) {
      values.set("ce", false);
    }
    return values;
  };
  const privacyParameters = (): Parameters => {
    const values: Parameters = new Map();
    const modes = new Map([
      ["COOKIES_BY_CATEGORY", 3],
      ["NO_COOKIES", 2],
      ["OPT_IN", settings?.hideDecline ? 0 : 1],
    ]);
    if (settings) {
      values.set("pt", modes.get(settings.mode));
    }
    const { categories } = consent ?? {};
    const bits = categories
      ? Number(categories.necessary) +
        2 * Number(categories.analytics) +
        4 * Number(categories.advertisement) +
        8 * Number(categories.functionality)
      : 0;
    values.set("cc", bits);
    return values;
  };
  const send = (file: string, own: Parameters) => {
    if (
      (isLimited && !cookies.domain) ||
      optedOut() ||
      !isEnabled ||
      !mayReport()
    ) {
      return false;
    }
    const views = Number((visit ?? readVisit(cookies)).views);
    const query = new Map([
      ...own,
      ...clientParameters(fingerprint()),
      ...pageParameters({
        first: host.first(),
        isFirstPage: views <= 1,
        page,
        portalId,
      }),
      ...userParameters(),
      ...privacyParameters(),
    ]);
    const address = `https://${trackingDomain}/${file}.gif?${writeQuery(query)}`;
    // The page's fingerprint() may have refused in the meantime.
    if (!mayReport()) {
      return false;
    }
    log("Sending Request", Object.fromEntries(own), address);
    host.notes?.sent(own.get("k"), address);
    imageOf(address);
    return true;
  };
  const sendKind = (kind: number, values: [string, Value][] = []) =>
    send("__ptq", new Map<string, Value>([["k", kind], ...values]));
  const sendEvent = (
    file: "__ptbe" | "__ptc",
    properties: Fields,
    name?: string
  ) =>
    send(
      file,
      new Map<string, Value>([
        ...(name === undefined ? [] : [["n", eventText(name)] as const]),
        ...Object.entries(properties).map(
          ([key, value]) => [`_${key}`, eventText(value)] as const
        ),
      ])
    );

  const linkError = (
    verdict: "hsfp_match" | "hsfp_mismatch" | "hsfp_skipped",
    link: LinkParameters,
    saved: Visitor
  ) => {
    if (
      hasCheckedLink ||
      optedOut() ||
      !isEnabled ||
      (isLimited && !cookies.domain)
    ) {
      return;
    }
    hasCheckedLink = true;
    const linked = link.visitor
      ? readVisitor(cookies, link.visitor)
      : undefined;
    const same = linked?.id === saved.id ? "same" : "diff";
    const relation = saved.recovered ? same : "none";
    const known = linked && cookies.hashes.includes(linked.domain);
    const choice = consent?.allowed ? "yes" : "no";
    const isWaiting = gates.has(gate) && !mayUseFingerprint();
    const message = [
      `${verdict} a=${portalId} c=${linked ? relation : "nohstc"}`,
      `dm=${Number(known ?? false)} hssc=${Number(Boolean(link.visit))}`,
      `pc=${consent ? choice : "none"}`,
      ...(verdict === "hsfp_skipped"
        ? [`r=${isWaiting ? "consent" : "notready"}`]
        : []),
    ].join(" ");
    log(message);
    reportError({ message, name: "FingerprintCheck" }, trackingDomain);
  };
  const mergeIdentity = (values: Fields) => {
    identity = { ...identity, ...values };
  };
  /** Continue the visitor and visit that a link from another site carries. */
  const followLink = (saved: Visitor, savedVisit: Visit) => {
    const link = linkParameters();
    if (link.email) {
      mergeIdentity({ email: link.email });
    }
    if (cookies.hashes.length === 0 || !link.fingerprint) {
      return;
    }
    const own = gatedFingerprint();
    if (own === undefined) {
      trace(21);
      linkError("hsfp_skipped", link, saved);
      return;
    }
    if (own !== link.fingerprint) {
      trace(12);
      linkError("hsfp_mismatch", link, saved);
      return;
    }
    linkError("hsfp_match", link, saved);
    if (link.visitor) {
      const linked = readVisitor(cookies, link.visitor);
      if (!cookies.hashes.includes(linked.domain)) {
        trace(13);
      } else if (visitor && visitor.id !== linked.id) {
        trace(14);
        mergeIdentity({ visitor: linked.id });
      } else if (saved.recovered) {
        trace(14);
        if (saved.id !== linked.id) {
          visitor = saved;
          mergeIdentity({ visitor: linked.id });
        }
      } else {
        trace(14);
        visitor = linked;
        visitor.resetDomain();
      }
    }
    if (link.visit) {
      const linked = readVisit(cookies, link.visit);
      if (cookies.hashes.includes(linked.domain)) {
        if (savedVisit.recovered) {
          savedVisit.merge(linked);
          visit = savedVisit;
        } else {
          visit = readVisit(cookies, link.visit, true);
        }
      }
    }
  };
  /** Use the ID that the page provides. */
  const followToken = (saved: Visitor) => {
    const token = host.token.get();
    if (!token) {
      return;
    }
    if (visitor?.id === token || saved.id === token || identity?.visitor) {
      trace(16);
      return;
    }
    trace(15);
    if (visitor || saved.recovered) {
      mergeIdentity({ visitor: token });
    } else {
      visitor = readVisitor(cookies, token, true);
    }
  };
  const tellCookies = (listener: CookieListener) =>
    listener(
      visitor?.text ?? null,
      visit?.text ?? null,
      gatedFingerprint() ?? null
    );
  const recognize = (legacy?: Visitor, isForced = false) => {
    if (hasCookies && !isForced) {
      return;
    }
    const saved = readVisitor(cookies);
    const savedVisit = readVisit(cookies);
    if (!hasReset) {
      followLink(saved, savedVisit);
      followToken(saved);
    }
    visitor ??= legacy ?? saved;
    visit ??= savedVisit;
    if (!isForced) {
      if (visit.recovered) {
        visit.increment();
        trace(18);
      } else if (!visitor.isNew) {
        visitor.rotate(visit.start);
        trace(17);
      }
    }
    if (!host.token.get()) {
      host.token.set(visitor.id);
    }
    whenPermitted(() => {
      visitor?.save(
        isOptIn() && settings?.hideDecline === false,
        consent?.allowed === true
      );
      visit?.save();
      trace(19);
    });
    for (const listener of tokenListeners) {
      listener(visitor.id);
    }
    for (const listener of cookieListeners) {
      tellCookies(listener);
    }
    hasCookies = true;
  };
  const resetIdentity = () => {
    hasReset = true;
    visitor = createVisitor(cookies);
    visit = createVisit(cookies);
    identity = undefined;
    recognize(undefined, true);
  };

  const decorate = (link: string) => {
    const id = fingerprint();
    if (id === undefined || !visitor || !visit || !host.isAllowed()) {
      return link;
    }
    return withParameter(
      withParameter(
        withParameter(link, "__hstc", visitor.text),
        "__hssc",
        visit.text
      ),
      "__hsfp",
      id
    );
  };
  const decorateLinks = (isWanted: (link: HTMLAnchorElement) => boolean) => {
    if (visitor) {
      for (const link of document.querySelectorAll("a")) {
        if (isWanted(link)) {
          const address = decorate(link.href);
          if (address !== link.href) {
            links.write(link, address, visitor.id);
          }
        }
      }
    }
  };

  const urlMatches = (pattern: string, address?: string) => {
    const current = page.path
      ? `${location.origin}${page.path}`
      : location.href;
    return matchesAddress(pattern, address || current.toLowerCase());
  };
  const watchRule = ({ eventId, handle, options, selector }: ClickRule) => {
    const mark = `data-hs-event-${domainHash(eventId)}`;
    const isHere = !options.url || urlMatches(options.url);
    try {
      for (const element of findElements(selector)) {
        const isWatched = element.getAttribute(mark) === "1";
        if (isWatched && !isHere) {
          element.removeEventListener("mousedown", handle);
          element.removeAttribute(mark);
        } else if (!isWatched && isHere) {
          element.addEventListener("mousedown", handle, {
            signal: host.signal,
          });
          element.setAttribute(mark, "1");
          host.signal.addEventListener(
            "abort",
            () => element.removeAttribute(mark),
            { once: true }
          );
        }
      }
    } catch {
      log(`Bad selector for ${portalId}: ${selector}, for event ${eventId}`);
    }
  };
  const formActivity = (
    kind: number,
    formId: string,
    contentId: FormActivity | string | undefined,
    more: FormActivity | undefined
  ) => {
    const content = isActivity(contentId) ? undefined : contentId;
    const options = isActivity(contentId) ? contentId : more;
    const values: [string, Value][] = [["fi", eventText(formId)]];
    const put = (name: string, value: Value) => {
      if (!isBlank(value)) {
        values.push([name, value]);
      }
    };
    put("fci", content);
    put("fvi", options?.formVariantId || options?.fvi);
    put("lfi", options?.leadFlowId || options?.lfi);
    const type = options?.formType;
    if (type === 0 || !isBlank(type)) {
      values.push(["ft", type]);
    }
    sendKind(kind, values);
  };

  const methods = {
    addContentMetadataListener(listener: (value: Fields) => void) {
      if (page.contentMetadata) {
        listener(page.contentMetadata);
      }
      contentListeners.push(listener);
    },
    addContentTypeListener(listener: (value: string) => void) {
      if (page.contentType) {
        listener(page.contentType);
      }
      typeListeners.push(listener);
    },
    /** Hear the values of the `__hstc` and `__hssc` cookies. */
    addCookieListener(listener: CookieListener) {
      if (visitor || visit) {
        tellCookies(listener);
      }
      cookieListeners.push(listener);
    },
    addHashedCookieDomain: (domain: string) => cookies.addDomain(domain),
    addIdentityListener(listener: CookieListener) {
      methods.addCookieListener(listener);
    },
    addPageIdListener(listener: (value: number | string) => void) {
      if (page.pageId) {
        listener(page.pageId);
      }
      pageListeners.push(listener);
    },
    addPrivacyConsentListener: host.privacy.addPrivacyConsentListener,
    /** Hear the ID of the visitor. */
    addUserTokenListener(listener: (id: string) => void) {
      if (visitor) {
        listener(visitor.id);
      }
      tokenListeners.push(listener);
    },
    /** Stop or resume tracking for this browser. */
    doNotTrack(options?: { track?: boolean }) {
      if (options?.track) {
        cookies.remove(optOutCookie);
      } else {
        cookies.set(optOutCookie, "yes", 180 * day);
      }
    },
    /** Pass the visitor on to the other sites of the account. */
    enableAutomaticLinker() {
      isLinking = true;
      recognize();
      if (cookies.hashes.length > 0) {
        whenPermitted(() =>
          decorateLinks(({ hostname }) => {
            const known = knownDomain(hostname, cookies.hashes);
            return (
              hostname !== "" &&
              hostname !== location.hostname &&
              known !== "" &&
              known !== cookies.domain
            );
          })
        );
      }
    },
    enableSecureCookie: () => cookies.setSecure(),
    getParentNodeModuleId: (element: Element) => moduleOf(element) ?? "",
    /** Add the visitor to a link, and open it unless `isQuiet` is set. */
    handleLink(link: string, target?: string | null, isQuiet = false) {
      const address = decorate(link);
      if (isQuiet) {
        return address;
      }
      window.open(address, target || "_self");
    },
    handleSearchLink(link: string) {
      whenPermitted(() => decorate(link));
    },
    handleSearchLinks() {
      recognize();
      whenPermitted(() =>
        decorateLinks(({ href }) =>
          /\/_hcms\/analytics\/search\/(?:conversion|request)/u.test(href)
        )
      );
    },
    /** Attach facts about the visitor, such as `email`, to the next requests. */
    identify(values: Fields, isEarly = false) {
      if (!isEarly) {
        recognize();
      }
      if (!mayReport()) {
        return;
      }
      if (isFields(values)) {
        mergeIdentity(values);
      } else {
        reportText(
          `Function identify was not called with a supported object: <${values}>`
        );
      }
    },
    logError: (error: Error, target?: string) => reportError(error, target),
    refreshPageHandlers() {
      for (const rule of rules) {
        watchRule(rule);
      }
    },
    removeCookies: () => forgetVisitor(cookies),
    /** Treat the browser as a new visitor. */
    resetVisitor() {
      resetIdentity();
      if (isLinking) {
        methods.enableAutomaticLinker();
      }
      methods.handleSearchLinks();
    },
    resetVisitorIdentity: resetIdentity,
    revokeCookieConsent: () => host.privacy.revokeCookieConsent(),
    setCanonicalUrl(url: string) {
      page.canonicalUrl = url;
    },
    setContentMetadata(value: Fields) {
      page.contentMetadata = value;
      for (const listener of contentListeners) {
        listener(value);
      }
    },
    setContentType(value: string) {
      page.contentType = value;
      for (const listener of typeListeners) {
        listener(value);
      }
    },
    setCookiesToSubdomain: (value: boolean) => cookies.setHostOnly(value),
    setDebugMode(value: boolean) {
      isDebug = value;
    },
    setLimitTrackingToCookieDomains(value: boolean) {
      isLimited = value;
    },
    setPageId(value: number | string) {
      page.pageId = value;
      for (const listener of pageListeners) {
        listener(value);
      }
    },
    /** Name the current page of a single-page site. */
    setPath(value: string) {
      const path = value === "" ? "/" : value;
      if (page.path && path !== page.path) {
        page.referrerPath = page.path;
      }
      page.path = path;
      methods.refreshPageHandlers();
      if (isLinking) {
        methods.enableAutomaticLinker();
      }
    },
    setPortalId(value: number | string) {
      portalId = value;
      recognize();
    },
    setTargetedContentMetadata(value: Value[]) {
      page.targetedContentMetadata = value;
    },
    setTrackingDomain(value: string) {
      trackingDomain = value === "" ? defaultHost : value;
    },
    setTrackingEnabled(value: boolean) {
      isEnabled = value;
    },
    setTrackingGate: (value: string) => gates.add(value),
    trackApproveCookieConsent: () => sendKind(28),
    trackAudioPlay(activity: AudioActivity = {}) {
      const values: [string, Value][] = [];
      const put = (name: string, value: Value) => {
        if (!isBlank(value)) {
          values.push([name, value]);
        }
      };
      put("afi", activity.fileId);
      put("aei", activity.episodeId);
      put("asi", activity.showId);
      put("amt", activity.moduleType);
      if (activity.duration !== undefined) {
        values.push(["ad", activity.duration]);
      }
      put("aps", activity.playSessionId);
      put("aep", activity.eventPhase);
      sendKind(33, values);
    },
    /** Report an event when a visitor presses matching elements. */
    trackClick(selector: string, eventId: string, options: ClickOptions = {}) {
      const rule: ClickRule = {
        eventId,
        handle({ target }) {
          // Older events have only a number. HubSpot no longer accepts them.
          if (
            portalId === undefined ||
            !eventId.startsWith(`pe${portalId}_`) ||
            !(target instanceof Element)
          ) {
            return;
          }
          const named: Element & {
            href?: Value | SVGAnimatedString;
            innerText?: Value;
            value?: Value;
          } = target;
          const parent = moduleOf(target);
          methods.trackCustomBehavioralEvent({
            name: eventId,
            properties: {
              hs_element_class: String(target.className),
              hs_element_id: target.id,
              hs_element_text: String(
                // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- HubSpot reports the text that the visitor sees.
                named.innerText || named.value || ""
              ).trim(),
              hs_link_href: named.href ? String(named.href) : undefined,
              hs_tracking_config_id: options.trackingConfigId,
              ...(parent && { hs_parent_module_id: parent }),
            },
          });
        },
        options,
        selector,
      };
      rules.push(rule);
      watchRule(rule);
    },
    trackClickEvent({ properties = {} }: { properties?: Fields }) {
      if (consent?.allowed) {
        recognize();
        sendEvent("__ptc", properties);
      }
    },
    /** Older snippets call these two. HubSpot no longer does anything with them. */
    trackConversion() {
      // Nothing to report.
    },
    trackCtaView(ctaId: string, variantId: string) {
      sendKind(12, [
        ["aij", `["${eventText(ctaId)}","${eventText(variantId)}"]`],
        ["rfc", 8],
      ]);
    },
    /** Send a custom event that the account has defined. */
    trackCustomBehavioralEvent(event: BehavioralEvent) {
      if (event) {
        recognize();
        sendEvent("__ptbe", fieldsOf(event.properties), event.name);
      }
    },
    trackDeclineCookieConsent: () => sendKind(29),
    trackEvent() {
      // Nothing to report.
    },
    trackFeedbackView({ surveyId, surveyType }: SurveyActivity = {}) {
      sendKind(26, [
        ["st", eventText(surveyType)],
        ["si", eventText(surveyId)],
      ]);
    },
    trackFormCompletion: (
      formId: string,
      contentId?: FormActivity | string,
      more?: FormActivity
    ) => formActivity(19, formId, contentId, more),
    trackFormInstall: (
      formId: string,
      contentId?: FormActivity | string,
      more?: FormActivity
    ) => formActivity(16, formId, contentId, more),
    trackFormInteraction: (
      formId: string,
      contentId?: FormActivity | string,
      more?: FormActivity
    ) => formActivity(18, formId, contentId, more),
    trackFormView: (
      formId: string,
      contentId?: FormActivity | string,
      more?: FormActivity
    ) => formActivity(15, formId, contentId, more),
    trackFormVisible: (
      formId: string,
      contentId?: FormActivity | string,
      more?: FormActivity
    ) => formActivity(17, formId, contentId, more),
    trackPageView() {
      recognize();
      const recovered = hasSentRecovery ? undefined : host.recovered();
      const isSent = sendKind(
        1,
        recovered === undefined ? [] : [["sr", recovered]]
      );
      hasSentRecovery ||= recovered !== undefined && isSent;
    },
    trackRevokeCookieConsent: () => sendKind(30),
    /** Compare the current page with a pattern in which `*` stands for anything. */
    urlMatches,
  };

  const answerDiagnostics = ({ data, origin, source }: MessageEvent<Value>) => {
    if (
      data === "hsAnalyticsDiag" &&
      /^https:\/\/(?:app|local)(?:-[a-z]{2}\d)?\.hubspot(?:qa)?\.com$/u.test(
        origin
      )
    ) {
      source?.postMessage(
        {
          canonicalUrl: page.canonicalUrl,
          debugLogs: debugLog.splice(0).map((entry) => JSON.stringify(entry)),
          trackingScripts: [
            ...document.querySelectorAll<HTMLScriptElement>("#hs-analytics"),
          ].map(({ src }) => src),
          type: "hsAnalyticsDiag",
        },
        { targetOrigin: origin }
      );
    }
  };
  return {
    /** Follow consent, and take over an ID from an older version of HubSpot. */
    begin() {
      host.signal.addEventListener("abort", links.restore, { once: true });
      host.privacy.addPrivacyConsentListener((choice) => {
        if (host.signal.aborted) {
          return;
        }
        consent = { allowed: permits(choice), categories: choice.categories };
        if (!consent.allowed) {
          trace(20);
          if (!host.keepsCookies()) {
            forgetVisitor(cookies);
          }
          links.restore();
          resetIdentity();
        }
      });
      host.privacy.addPrivacySettingsListener((choice) => {
        settings = choice;
      });
      const id = oldVisitorId(cookies, host.oldVisitorId());
      if (id) {
        recognize(readVisitor(cookies, id));
      }
      if (cookies.get("hsfirstvisit")) {
        cookies.remove("hsfirstvisit");
      }
      const canonical = canonicalLink();
      if (canonical) {
        page.relCanonicalUrl = canonical;
      }
      if (location.hash.includes("#hsdbg")) {
        window.addEventListener("message", answerDiagnostics, {
          signal: host.signal,
        });
      }
    },
    /** What other tools of HubSpot may know about the page and the visitor. */
    facts: (): Fields => ({
      canonicalUrl: page.canonicalUrl,
      contentType: page.contentType,
      hsfp: fingerprint(),
      hssc: visit?.text,
      hstc: visitor?.text,
      hutk: visitor?.id,
      pageId: page.pageId,
      path: page.path,
      referrerPath: page.referrerPath,
    }),
    methods,
    /** Run a command that may change settings, but not report anything. */
    mute(task: () => void) {
      isMuted = true;
      try {
        task();
      } finally {
        isMuted = false;
      }
    },
    reportError,
  };
};
export type Tracker = ReturnType<typeof createTracker>;
export type TrackerMethods = Tracker["methods"];
