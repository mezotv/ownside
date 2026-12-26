import { exposeGlobal, later } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { compress, utf8Bytes } from "./compress.js";
import { decodeGpp, gppFromTcf } from "./consent-string.js";
import {
  announceConsent,
  forgetConsent,
  isDecided,
  isRefusal,
  mayTrack,
  narrowConsent,
  parseConsentReply,
  saveConsent,
  withoutGrants,
} from "./consent.js";
import { identifyShopper, observeSubmittedEmails } from "./email-capture.js";
import type { ShopHost } from "./email-capture.js";
import { observeRuledForms } from "./forms.js";
import type { FormReport } from "./forms.js";
import { createFrameProxy } from "./frame-proxy.js";
import { createNetwork } from "./network.js";
import { pageState } from "./page.js";
import {
  allowsMatch,
  holdsIdOfPartner,
  isIdOfPartner,
  refusesIdPartner,
} from "./partners.js";
import { installPlatform } from "./platform.js";
import type { PlatformHost } from "./platform.js";
import { observeProviderForms } from "./provider-forms.js";
import { redactCards } from "./redaction.js";
import { isTimed, observeAttention, observeTiming } from "./timing.js";
import type { ReportStatus } from "./timing.js";
import { createTracker } from "./tracker.js";
import type { Tracker } from "./tracker.js";
import type {
  AdrollGlobals,
  AdrollSettings,
  ConsentDecision,
  ConsentRecord,
} from "./types.js";
import {
  bannerSeenKey,
  createVisitor,
  deleteCookie,
  forgetCookie,
  forgetVisits,
} from "./visitor.js";

export interface RunWork {
  /** Let `flush()` wait for a request. */
  track: (task: Promise<void>) => Promise<void>;
  tracker: Tracker;
}
export type AdrollHost = PlatformHost & ShopHost;
export interface RunOptions {
  advertiserId: string;
  /** Provide the TCF and GPP functions when the page has no consent platform. */
  consentPlatform: boolean;
  globals: AdrollGlobals;
  pixelId: string;
  /** Runs when the visitor refuses, and tells whether the pixel had started. */
  refused: (hadStarted: boolean) => void;
  /** Runs when a decision lets the pixel start. */
  rendered: (work: RunWork) => void;
  settings: AdrollSettings;
  signal: AbortSignal;
}

const paramsCookie = "__adroll_consent_params";
const dailyKey = "adroll_pxlcat";
const day = 86_400_000;
const longestPage = 100_000;
const partnerTimeout = 1000;

const randomDigits = () => {
  const [first = 0, second = 0] = crypto.getRandomValues(new Uint32Array(2));
  return Number(`0.${first}${second}`);
};
const randomSession = () =>
  Array.from({ length: 4 }, () =>
    Math.round(1e11 * randomDigits())
      .toString(16)
      .padEnd(8, "0")
      .slice(0, 8)
  ).join("");

/** Browsers for which AdRoll asks 33Across for an ID. */
const usesPartnerId = (experiments: string[]) => {
  const agent = navigator.userAgent.toLowerCase();
  const version = (pattern: RegExp) =>
    Number(pattern.exec(agent)?.groups?.version ?? "999");
  if (!agent.includes("safari/")) {
    return false;
  }
  if (agent.includes(" edg/")) {
    return version(/ edg\/(?<version>\d+)/u) >= 79;
  }
  return agent.includes(" chrome/")
    ? experiments.includes("33lexchrome")
    : version(/ version\/(?<version>\d+)/u) >= 11;
};

/** Delete what the pixel stored for this visitor, now or on an earlier visit. */
const forgetTracking = () => {
  forgetVisits();
  writeStorage("localStorage", dailyKey, null);
  for (const key of ["adroll_tpc", "adroll_dqs", "adroll_flgs"]) {
    writeStorage("sessionStorage", key, null);
  }
};
/** Delete the identifiers and the recorded choice. */
export const forgetVisitor = () => {
  forgetTracking();
  forgetConsent();
  forgetCookie(paramsCookie);
  writeStorage("localStorage", bannerSeenKey, null);
};

const readDecision = async (response: Response) => {
  try {
    return parseConsentReply(await response.text());
  } catch {
    // Consent was withdrawn, or the connection failed, before the whole reply arrived.
  }
};

/** `isUnsaved` keeps the visitor's choice for the next page, until AdRoll has it. */
const keepDecision = (
  { allowed, showBanner: isAsking }: ConsentDecision,
  data: ConsentRecord,
  isUnsaved: boolean
) => {
  if (!isDecided(allowed) && !data.arconsent && !data.euconsent) {
    // An earlier grant must not reach AdRoll again.
    forgetConsent();
  }
  saveConsent(data);
  if (!isAsking && !isUnsaved) {
    deleteCookie(paramsCookie);
  }
};

/** One run of the pixel, from a grant until its signal aborts. */
export const startRun = ({
  advertiserId,
  consentPlatform,
  globals,
  pixelId,
  refused,
  rendered,
  settings,
  signal,
}: RunOptions) => {
  const host: AdrollHost = window;
  const hasPlatform = host.__tcfapi !== undefined;
  const startedAt = Date.now();
  const state = pageState(globals);
  const visitor = createVisitor(state);
  let isRefused = false;
  /** Ends when the visitor refuses. The banner and the platform go on. */
  let tracking = new AbortController();
  signal.addEventListener("abort", () => tracking.abort(), { once: true });
  const view = String(1e11 * randomDigits());
  const network = createNetwork({
    isRefused: () => isRefused,
    signal,
    state,
    trackingSignal: () => tracking.signal,
    view,
    visitor,
  });
  const tracker = createTracker({
    advertiserId,
    network,
    pixelId,
    settings,
    startedAt,
    state,
    visitor,
  });
  const account = `${advertiserId}/${pixelId}`;
  const work = new Set<Promise<void>>();
  const track = async (task: Promise<void>) => {
    work.add(task);
    await task;
    work.delete(task);
  };
  const eventListeners: (() => void)[] = [];
  /** Partners that were asked to match the visitor since the last refusal. */
  const matched = new Set<string>();
  /** The number of the last request for a decision, and of the last one that counted. */
  let asked = 0;
  let settled = 0;
  let measured = false;
  let partnerAsked = false;
  let rendering = false;

  state.set("adroll_sid", randomSession());
  if (settings.tagSource) {
    state.set("adroll_tag_source", settings.tagSource);
  }
  if (settings.consentDecision?.experiments) {
    state.set("adroll_exp_list", settings.consentDecision.experiments);
  }
  const experiments = () => globals.adroll_exp_list ?? [];

  const report: ReportStatus = (event, status, value, extra) =>
    network.signal(
      network.address(
        `/pex/${account}?${[
          `ev=${encodeURIComponent(event)}`,
          `es=${encodeURIComponent(status)}`,
          `esv=${encodeURIComponent(value ?? "")}`,
          `pv=${view}`,
          ...(extra ? [`ex=${encodeURIComponent(JSON.stringify(extra))}`] : []),
        ].join("&")}`
      )
    );
  /** AdRoll's worklets read the request parameters from session storage. */
  const shareParameters = () => {
    if (globals.adroll_tpc) {
      writeStorage("sessionStorage", "adroll_tpc", globals.adroll_tpc);
    }
    writeStorage(
      "sessionStorage",
      "adroll_dqs",
      network.address("/").split("?")[1] ?? ""
    );
    writeStorage(
      "sessionStorage",
      "adroll_flgs",
      "joinAdInterestGroup" in navigator ? "1" : "0"
    );
  };

  const onPlatformEvent = (task: () => void) => {
    const api = host.__tcfapi;
    if (!consentPlatform && !api) {
      eventListeners.push(task);
      return true;
    }
    if (!api) {
      return false;
    }
    let id: string | number | undefined;
    api("addEventListener", 2, (data) => {
      const listener = fieldsOf(data).listenerId;
      id ??= listener === undefined ? undefined : String(listener);
      task();
    });
    signal.addEventListener(
      "abort",
      () => {
        if (id !== undefined && host.__tcfapi === api) {
          api(
            "removeEventListener",
            2,
            () => {
              // Nothing depends on the answer.
            },
            id
          );
        }
      },
      { once: true }
    );
    return true;
  };

  const reportPlatform = (
    { advertiserCountry, data, gdpr, visitorCountry }: ConsentDecision,
    final = false
  ) => {
    if (!host.__tcfapi && !host.__gpp && !final) {
      later(tracking.signal, 1000, () =>
        reportPlatform(
          {
            allowed: true,
            ...(advertiserCountry && { advertiserCountry }),
            ...(data && { data }),
            ...(gdpr && { gdpr }),
            ...(visitorCountry && { visitorCountry }),
          },
          true
        )
      );
      return;
    }
    const facts: [string, number | string][] = [
      ["tcf", host.__tcfapi ? 1 : 0],
      ["tcflocator", "__tcfapiLocator" in window ? 1 : 0],
      ["gpp", host.__gpp ? 1 : 0],
      ["adv_country", advertiserCountry ?? ""],
      ["user_country", visitorCountry ?? ""],
    ];
    report(
      "chktcf",
      data?.banner ?? "",
      `GDPR=${gdpr ? 1 : 0}`,
      Object.fromEntries(facts)
    );
  };

  const sendPageContent = () => {
    const content = settings.pageContent;
    const last = Number(readStorage("localStorage", dailyKey) ?? 0);
    if (
      !content ||
      visitor.isNew ||
      navigator.userAgent.includes("Mobile") ||
      last > Date.now() - day
    ) {
      return;
    }
    const started = Date.now();
    later(tracking.signal, 100, () => {
      const html = document
        .querySelector(content.scope)
        ?.innerHTML.replaceAll(
          /<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/gu,
          ""
        );
      const packed = compress(utf8Bytes(redactCards(html ?? "")));
      if (html === undefined || packed.length > longestPage) {
        return;
      }
      track(
        network.post(
          `/pxl/cat/${advertiserId}`,
          JSON.stringify({ h: packed, x: content.category }),
          false
        )
      );
      writeStorage("localStorage", dailyKey, String(started));
    });
  };

  const sendForm = ({ email, json, provider }: FormReport) => {
    if (email) {
      tracker.identifyEmail(email);
    }
    const suffix = provider ? `&fp=${encodeURIComponent(provider)}` : "";
    track(
      network.post(
        `/form/${advertiserId}?pv=${encodeURIComponent(view)}${suffix}`,
        json
      )
    );
  };
  const observePage = () => {
    const { signal: active } = tracking;
    const { emailCapture, forms } = settings;
    const formScope = forms && document.querySelector(forms.scope);
    if (forms?.fields && formScope) {
      observeRuledForms(active, formScope, forms.fields, sendForm);
    }
    if (forms?.providers && formScope) {
      observeProviderForms(active, formScope, forms.providers, sendForm);
    }
    const emailScope =
      emailCapture && document.querySelector(emailCapture.scope);
    if (emailScope) {
      observeSubmittedEmails(active, emailScope, (email) =>
        tracker.sendEmail(email, "sendrolling")
      );
      identifyShopper(active, host, tracker.identify);
    }
  };
  const startRecorder = () => {
    if (!settings.interactions) {
      return;
    }
    const kept = new Set([0, 4, 9, 16, 23, 25]);
    const relevant = (events: Fields[string]) =>
      listOf(events).filter((event) => kept.has(Number(listOf(event)[1])));
    const stop = settings.interactions({
      projectId: `Cla${advertiserId}`,
      upload(payload) {
        const parsed = parseFields(payload);
        if (!parsed) {
          return;
        }
        const reduced = JSON.stringify({
          ...parsed,
          a: relevant(parsed.a),
          p: relevant(parsed.p),
        });
        network.signal(
          network.address(`/cla/${account}?ex=${compress(utf8Bytes(reduced))}`)
        );
      },
    });
    tracking.signal.addEventListener("abort", stop, { once: true });
  };
  /** Ask each allowed partner once. A later decision can allow more of them. */
  const matchPartners = () => {
    for (const partner of settings.cookieMatch ?? []) {
      if (
        !matched.has(partner) &&
        allowsMatch(globals.__adroll_consent, partner)
      ) {
        matched.add(partner);
        network.image(
          network.address(
            `/cm/${encodeURIComponent(partner)}/out?advertisable=${advertiserId}`
          )
        );
      }
    }
  };
  const render = () => {
    if (rendering) {
      matchPartners();
      return;
    }
    rendering = true;
    observePage();
    matchPartners();
    report("clarity", "load");
    later(tracking.signal, 200, startRecorder);
    rendered({ track, tracker });
    visitor.recordVisit(advertiserId);
    visitor.recordVisit(pixelId);
    tracker.ready();
  };

  const setPartnerId = (name: string, value: string) => {
    const isBlocked =
      isRefused ||
      (isIdOfPartner(name) && refusesIdPartner(globals.__adroll_consent));
    if (name && value && !isBlocked) {
      state.set(
        "adroll_tpc",
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`
      );
    }
  };
  /** Wait at most a second for a partner ID, then start. */
  const renderWithPartner = async () => {
    const { signal: active } = tracking;
    const { country_code: country = "", region_name: region = "" } =
      globals.__adroll_consent_data?.ipgeo ?? {};
    const applies =
      settings.thirdPartyId &&
      !partnerAsked &&
      !refusesIdPartner(globals.__adroll_consent) &&
      globals.__adroll_consent_is_gdpr !== true &&
      country.toLowerCase() === "us" &&
      region.toLowerCase() !== "california" &&
      !experiments().includes("block33a") &&
      usesPartnerId(experiments());
    partnerAsked = true;
    if (!applies || !settings.thirdPartyId) {
      render();
      return;
    }
    const target = network.address(`/lex/${account}?id=\${PUBTOK}&pv=${view}`);
    const { promise: timeout, resolve } = Promise.withResolvers<null>();
    later(active, partnerTimeout, () => resolve(null));
    try {
      const id = await Promise.race([
        settings.thirdPartyId(
          `https://lex.33across.com/ps/v1/pubtoken/?pid=115&event=rtg&us_privacy=&rnd=${view}&ru=${encodeURIComponent(target)}`
        ),
        timeout,
      ]);
      if (id && !active.aborted) {
        setPartnerId("lx3", id);
        shareParameters();
      }
    } catch {
      // The pixel starts without the ID.
    }
    if (!active.aborted) {
      render();
    }
  };

  const platform = consentPlatform
    ? installPlatform(signal, host, state)
    : undefined;

  /** Shopify's custom banner asks again, so its own answer decides. */
  const waitsForShop = (
    decision: ConsentDecision,
    apply: (decision: ConsentDecision) => void
  ) => {
    if (
      !host.Shopify ||
      !decision.gdpr ||
      decision.allowed !== true ||
      !decision.data?.banner?.startsWith("custom")
    ) {
      return false;
    }
    // A platform in a parent frame can answer when this page has none of its own.
    const proxy =
      host.__tcfapi === undefined ? createFrameProxy(signal) : undefined;
    const integrated = [...document.querySelectorAll("script")].some(
      ({ src }) => src.includes("shopify_rolling_bootstrap")
    );
    const api = host.__tcfapi ?? proxy;
    if (!integrated || !api) {
      report(
        "wait_shopify_consent",
        integrated ? "not-tcf22" : "not-integration",
        "undefined"
      );
      return false;
    }
    const data = { ...decision.data, banner: "shopify_tcf" };
    const current = settled;
    let done = false;
    report("wait_shopify_consent", "wait-consent", "undefined");
    if (proxy) {
      const undo = exposeGlobal(host, "__tcfapi", proxy);
      signal.addEventListener("abort", undo, { once: true });
    }
    api("addEventListener", 2, (answer) => {
      const { cmpStatus, vendor } = fieldsOf(answer);
      const isSettled =
        cmpStatus === "loaded" || cmpStatus === "useractioncomplete";
      if (
        isSettled &&
        settled === current &&
        !done &&
        !signal.aborted &&
        fieldsOf(fieldsOf(vendor).consents)[130]
      ) {
        done = true;
        report("wait_shopify_consent", "consent-allow", "undefined");
        apply({ ...decision, data });
      }
    });
    return true;
  };

  /** Ask the site's proxy for a decision. Its script is read as text. */
  const requestConsent = async (
    address: string,
    apply: (decision: ConsentDecision) => void
  ) => {
    asked += 1;
    const number = asked;
    const response = await network.consent.load(address);
    const decision = response?.ok ? await readDecision(response) : undefined;
    // An answer must not undo a choice that the visitor made in the meantime.
    if (decision && !signal.aborted && number >= settled) {
      settled = number;
      state.set("adroll_exp_list", decision.experiments ?? []);
      apply(decision);
    }
  };
  const publishDecision = (
    { advertiserCountry, allowed, gdpr, visitorCountry }: ConsentDecision,
    data: ConsentRecord
  ) => {
    state.set("__adroll_consent", allowed);
    state.set("__adroll_consent_is_gdpr", gdpr === true);
    state.set("__adroll_consent_data", data);
    if (visitorCountry) {
      state.set("__adroll_consent_user_country", visitorCountry);
    }
    if (advertiserCountry) {
      state.set("__adroll_consent_adv_country", advertiserCountry);
    }
    const gpp = data.gppconsent || gppFromTcf(data.euconsent);
    if (gpp) {
      state.set("__adroll_consent_gpp", decodeGpp(gpp));
    } else if (allowed !== null && !isDecided(allowed)) {
      // The platform must not go on answering from an earlier grant.
      state.clear("__adroll_consent_gpp");
    }
  };
  const dropPartnerId = (allowed: ConsentDecision["allowed"]) => {
    if (refusesIdPartner(allowed) && holdsIdOfPartner(globals.adroll_tpc)) {
      state.clear("adroll_tpc");
      writeStorage("sessionStorage", "adroll_tpc", null);
    }
  };
  /**
   * Take back at once what a new choice no longer allows. AdRoll's answer brings the
   * full record later, or never.
   */
  const withdraw = (
    query: string,
    apply: (decision: ConsentDecision, isUnsaved: boolean) => void
  ) => {
    const allowed = globals.__adroll_consent ?? null;
    if (!isDecided(allowed)) {
      return;
    }
    const gdpr = globals.__adroll_consent_is_gdpr === true;
    const data = withoutGrants(globals.__adroll_consent_data ?? {});
    if (isRefusal(query)) {
      apply({ allowed: false, data, gdpr }, true);
    } else if (new URLSearchParams(query).has("_p")) {
      const narrowed = narrowConsent(allowed, query);
      publishDecision({ allowed: narrowed, gdpr }, data);
      dropPartnerId(narrowed);
      platform?.announce();
    }
  };
  /** Send a choice of the visitor. A refusal counts before and without an answer. */
  const sendChoice = (
    query: string,
    address: string,
    apply: (decision: ConsentDecision, isUnsaved?: boolean) => void
  ) => {
    const refuses = isRefusal(query);
    track(
      requestConsent(address, (decision) => {
        const { allowed } = decision;
        if (!refuses || (allowed !== null && !isDecided(allowed))) {
          apply(decision);
        }
      })
    );
    settled = asked;
    withdraw(query, apply);
  };

  const writeConsent = (
    query: string,
    apply: (decision: ConsentDecision) => void
  ) => {
    if (settings.consentServer !== undefined) {
      const suffix = globals.adroll_fpconsent ? "&_afc=1" : "";
      sendChoice(
        query,
        network.address(
          `/consent/write?${query}${suffix}`,
          settings.consentServer
        ),
        apply
      );
    }
  };
  const showBanner = async (apply: (decision: ConsentDecision) => void) => {
    if (
      settings.consentServer === undefined ||
      window !== window.top ||
      location.pathname.includes("/optout") ||
      globals.__adroll_consent_banner
    ) {
      return;
    }
    const { openBanner } = await import("./banner.js");
    if (signal.aborted || globals.__adroll_consent_banner) {
      return;
    }
    await openBanner({
      advertiserId,
      image: network.consent.image,
      onChange: () => platform?.announce(),
      onChoice: (query) => {
        const suffix = globals.adroll_fpconsent ? "&_afc=1" : "";
        const address = `${settings.consentServer}/consent/write?${query}${suffix}`;
        sendChoice(query, address, apply);
      },
      signal,
      state,
    });
  };
  /** Tell the site, and AdRoll's banner, that the visitor has to decide. */
  const askVisitor = (
    decision: ConsentDecision,
    apply: (decision: ConsentDecision) => void
  ) => {
    const { allowed, data, gdpr } = decision;
    const wanted = gdpr && (data?.banner === "adroll" || decision.showBanner);
    if (allowed === null || wanted) {
      settings.onConsentNeeded?.(decision);
    }
    if (wanted && settings.consentBanner) {
      track(showBanner(apply));
    }
  };

  /** Stop everything but the banner and the platform, which can take a new choice. */
  const refuse = () => {
    isRefused = true;
    const hadStarted = rendering;
    tracking.abort();
    tracking = new AbortController();
    rendering = false;
    measured = false;
    partnerAsked = false;
    matched.clear();
    state.clear("adroll_tpc");
    visitor.forget();
    forgetTracking();
    tracker.reset();
    refused(hadStarted);
  };
  const applyConsent = (decision: ConsentDecision, isUnsaved = false) => {
    if (signal.aborted || waitsForShop(decision, applyConsent)) {
      return;
    }
    const { allowed } = decision;
    const data = decision.data ?? {};
    if (allowed !== null) {
      if (isDecided(allowed)) {
        isRefused = false;
      } else {
        refuse();
      }
    }
    const event =
      globals.__adroll_consent === undefined
        ? "nextroll-consent"
        : "nextroll-consent-modified";
    publishDecision(decision, data);
    dropPartnerId(allowed);
    askVisitor(decision, applyConsent);
    platform?.ready();
    if (allowed === null) {
      const saved = readCookie(paramsCookie);
      if (saved && !decision.showBanner) {
        writeConsent(saved, applyConsent);
      }
      return;
    }
    keepDecision(decision, data, isUnsaved);
    platform?.announce();
    if (!isDecided(allowed)) {
      return;
    }
    visitor.ensure();
    shareParameters();
    announceConsent(state, event);
    for (const listener of eventListeners) {
      listener();
    }
    if (experiments().includes("multidexp")) {
      report("multid", "load");
    }
    sendPageContent();
    if (!measured) {
      measured = true;
      observeAttention(tracking.signal, report);
    }
    reportPlatform(decision);
    track(renderWithPartner());
  };
  const checkConsent = () => {
    const saved = new URLSearchParams(readCookie(paramsCookie)).get("_s");
    const query = [
      ...(globals.adroll_fpconsent ? ["_afc=1"] : []),
      `_s=${saved || globals.adroll_sid}`,
      "_b=2",
    ];
    if (location.hash.startsWith("#_ar_gdpr=")) {
      const dbg = unescape(location.hash.slice(10));
      // The visitor's address must not add parameters of its own.
      query.push(String(new URLSearchParams({ dbg })));
    }
    track(
      requestConsent(
        network.address(
          `/consent/check/${advertiserId}?${query.join("&")}`,
          settings.consentServer
        ),
        (decision) => {
          const choice = readCookie(paramsCookie);
          if (choice && isRefusal(choice) && isDecided(decision.allowed)) {
            // AdRoll never received the refusal of an earlier page.
            const data = withoutGrants(decision.data ?? {});
            applyConsent({ ...decision, allowed: false, data }, true);
            writeConsent(choice, applyConsent);
          } else {
            applyConsent(decision);
          }
        }
      )
    );
  };

  shareParameters();
  globals.dataLayer?.push({ event: "nextroll-ready" });
  if (isTimed(advertiserId)) {
    observeTiming({
      advertiserId,
      network,
      onPlatformEvent,
      pixelId,
      signal,
      since: hasPlatform ? 0 : startedAt,
      state,
    });
  }
  if (settings.consentServer === undefined) {
    applyConsent({ allowed: true, ...settings.consentDecision });
  } else if (globals.adroll_fpconsent === undefined) {
    later(signal, 100, checkConsent);
  } else {
    checkConsent();
  }
  // AdRoll's dashboard asks an open page which pixel it has.
  window.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent<string>) => {
      const message = parseFields(String(data));
      if (
        experiments().includes("pixchk") &&
        /^https?:\/\/[^/:]*\.adroll\.com(?::\d+)?$/u.test(origin) &&
        message?.cmd === "pixchk"
      ) {
        const reply = {
          adv_id: advertiserId,
          cmd: "pixrpl",
          pix_id: pixelId,
          token: textOf(message.token) ?? message.token,
        };
        source?.postMessage(JSON.stringify(reply), { targetOrigin: origin });
      }
    },
    { signal }
  );

  return {
    /** Whether one partner, or the pixel itself, may be used. */
    allows(partner = "a") {
      const consent = globals.__adroll_consent;
      return isFields(consent) ? consent[partner] : consent === true;
    },
    /** Whether the visitor may be matched with the partner of this code. */
    allowsMatch: (code: string) => allowsMatch(globals.__adroll_consent, code),
    applyConsent(decision: ConsentDecision) {
      // Answers to earlier requests no longer count.
      asked += 1;
      settled = asked;
      applyConsent(decision);
    },
    async flush() {
      await Promise.allSettled(work);
    },
    /** Delete what the pixel stored for this visitor. */
    forget() {
      visitor.forget();
      forgetVisitor();
    },
    isTracking: () => mayTrack(globals.__adroll_consent),
    network,
    report,
    restore: state.restore,
    setPartnerId,
    showBanner: () => showBanner(applyConsent),
    state,
    track,
    tracker,
    visitor,
    writeConsent: (query: string) => writeConsent(query, applyConsent),
  };
};
export type Run = ReturnType<typeof startRun>;
