import { quietly } from "@ownside/core/async";
import { tryBeacon } from "@ownside/core/transport";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { node, whenParsed } from "./dom.js";
import { consentBanner, gpcBanner } from "./privacy-banner.js";
import { HubSpotConsent } from "./privacy-consent.js";
import type { ConsentChoice } from "./privacy-consent.js";
import {
  choiceCookie,
  forgetVisitor,
  gpcCookie,
  noticeCookie,
  privacyCookies,
  retiredCookies,
} from "./privacy-cookies.js";
import { customLook, simpleLook } from "./privacy-look.js";
import { bannerMetrics, timeNow } from "./privacy-metrics.js";
import {
  describeSetting,
  matchSetting,
  policies,
  policyName,
  readPlace,
  readSetting,
} from "./privacy-settings.js";
import type { BannerSetting, PrivacySettings } from "./privacy-settings.js";

export type ConsentListener = (consent: HubSpotConsent, version: "v2") => void;
export type SettingsListener = (
  settings: PrivacySettings,
  version: "v2"
) => void;
/** A command of the `_hsp` queue. */
export type PrivacyCommand =
  | readonly ["addCookieDomain" | "setApiBaseUrl" | "setGeoLocation", string]
  | readonly ["addEnabledFeatureGates", string[]]
  | readonly ["addPrivacyConsentListener", ConsentListener]
  | readonly ["addPrivacySettingsListener", SettingsListener]
  | readonly ["setBannerSettings" | "setCustomizationSettings", Fields]
  | readonly ["setBusinessUnitId", number]
  | readonly ["setCookiesToSubdomain" | "setUseSecureCookies", boolean]
  | readonly ["setHubSpotConsent", ConsentChoice]
  | readonly [
      | "hideBanner"
      | "revokeCookieConsent"
      | "setUseGeoLocation"
      | "showBanner"
      | "useGoogleConsentModeV2",
    ];
export type ConsentReport =
  | "trackApproveCookieConsent"
  | "trackDeclineCookieConsent"
  | "trackRevokeCookieConsent";
/**
 * Why the current choice applies: the visitor or the page gave it, the page started with
 * it, or a banner refuses until the visitor answers.
 */
export type ConsentBasis = "answer" | "notice" | "start";
/** The value of Google's consent mode for one kind of storage. */
type Grant = "denied" | "granted";
export interface GoogleConsent {
  ad_personalization: Grant;
  ad_storage: Grant;
  ad_user_data: Grant;
  analytics_storage: Grant;
}

export interface PrivacyHost {
  /** Values that a page may set at any time. */
  flags: () => {
    contentId?: string | number | undefined;
    /** The page passed a choice, which keeps the banner away. */
    isChosen?: boolean;
    isDisabled?: boolean;
    isScanned?: boolean;
  };
  /** Remove what a refused choice no longer permits. */
  forget: (choice: HubSpotConsent) => void;
  /** Pass a choice to Google's tags. */
  google: (consent: GoogleConsent) => void;
  /** Whether this is the choice with which the page started. */
  isStart: (choice: ConsentChoice | Fields) => boolean;
  /** Whether a refusal also stops requests that carry no visitor ID. */
  isStrict: boolean;
  /** The API that serves banners and counts what visitors do with them. */
  endpoint: string;
  /** Report a choice to HubSpot's analytics. */
  report: (action: ConsentReport) => void;
  signal: AbortSignal;
  /** Load the font of the banner from Google. */
  webFonts: boolean;
}

/** Countries where Google expects a refusal by default. */
const strictCountries = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB".split(
    " "
  )
);
const localFonts = new Set([
  "arial",
  "arial-black",
  "comic sans ms",
  "courier",
  "courier new",
  "georgia",
  "helvetica",
  "impact",
  "palatino",
  "sans-serif",
  "system-ui",
  "tahoma",
  "times new roman",
  "trebuchet ms",
  "verdana",
]);
const optInPolicies = new Set<number>([policies.optIn, policies.byCategory]);
const optOutPolicies = new Set<number>([
  policies.optOut,
  policies.optOutByCategory,
]);
const silentPolicies = new Set<number>([policies.noBanner, policies.noCookies]);
const bannerHost = /^https:\/\/js-?.{0,3}\.hs-banner(?:qa)?\.com/u;

interface ConsentEffects {
  basis?: ConsentBasis;
  forward?: boolean;
  persist?: boolean;
  report?: boolean;
}

const tell = <Item>(
  listener: (item: Item, version: "v2") => void,
  item: Item
) => {
  try {
    listener(item, "v2");
  } catch {
    // A failing listener must not keep the others from hearing the choice.
  }
};
const readLook = (value: Value) => (value ? fieldsOf(value) : undefined);
const loadLocation = async (address: string, signal: AbortSignal) => {
  const response = await fetch(address, { signal });
  if (!response.ok) {
    throw new Error(`HubSpot's location service answered ${response.status}`);
  }
  return await response.text();
};
const testValue = (name: string) =>
  location.search.includes(name)
    ? (new URLSearchParams(location.search).get(name) ?? "")
    : undefined;

/** HubSpot's cookie banner, and the consent that the rest of HubSpot follows. */
export const createPrivacy = (host: PrivacyHost) => {
  const { signal } = host;
  const cookies = privacyCookies();
  const metrics = bannerMetrics();
  const settings: BannerSetting[] = [];
  const consentListeners: ConsentListener[] = [];
  const settingsListeners: SettingsListener[] = [];
  const isTest = location.search.includes("_hsPrivacyTest");
  let api = host.endpoint;
  let businessUnit = 0;
  let consent: HubSpotConsent | undefined;
  let basis: ConsentBasis = "answer";
  let isRevoked = false;
  let isSet = false;
  /** Counts the choices, so that a newer one ends what an older one still does. */
  let turn = 0;
  let place: string | undefined;
  let setting: BannerSetting | undefined;
  let ownLook: Fields | undefined;
  let wildcardLook: Fields | undefined;
  let parent: HTMLElement | undefined;
  let usesGoogle = false;
  let usesLocation = false;
  let hasReportedPlace = false;
  /** A refusal may still wait in the queue until then. */
  let hasDrained = false;
  let placeWork: Promise<string> | undefined;
  metrics.rawPerfMetrics.bannerInitAt = timeNow();

  const isDeclined = () => host.isStrict && consent?.isRefusal() === true;
  const wildcardHost = () =>
    `${businessUnit === 0 ? "" : `${businessUnit}.`}wildcard.hs-banner.com`;
  const locate = async () => {
    const { rawPerfMetrics } = metrics;
    rawPerfMetrics.usesGeolocation = true;
    rawPerfMetrics.geolocationRequestedAt = timeNow();
    const pretended = testValue("_hsGeoTargetingTest");
    if (pretended !== undefined) {
      return pretended;
    }
    let found: string | undefined;
    try {
      found = await loadLocation(`${api}/cf-location`, signal);
    } catch {
      // The older address may still answer.
    }
    if (!found) {
      if (isDeclined()) {
        return "";
      }
      try {
        found = await loadLocation(
          `https://${new URL(api).hostname}/cookie-banner-public/v2/cf-location`,
          signal
        );
      } catch {
        return "";
      }
    }
    rawPerfMetrics.geolocationReceivedAt = timeNow();
    return found;
  };
  const reportPlace = (isRegion: boolean) => {
    if (hasReportedPlace) {
      return;
    }
    hasReportedPlace = true;
    const address = `${api}/geolocation-reporting`;
    if (!tryBeacon(address, JSON.stringify(isRegion))) {
      void quietly(
        (async () => {
          await fetch(
            `${address}${isRegion ? "?missingRegionInUS=true" : ""}`,
            { keepalive: true }
          );
        })()
      );
    }
  };
  /** Report a location without a country, unless the visitor or the page refuses. */
  const checkPlace = () => {
    if (!hasDrained || place === undefined || signal.aborted || isDeclined()) {
      return;
    }
    const { country, region } = readPlace(place);
    if (!country) {
      reportPlace(false);
    } else if (country === "US" && !region) {
      reportPlace(true);
    }
  };
  const setPlace = (value: string) => {
    place = value;
    checkPlace();
  };

  const activity = (kind: "click" | "view", more: Fields = {}) => {
    if (!setting || isTest) {
      return;
    }
    const body = JSON.stringify({
      bannerGeoLocation: place ?? "",
      bannerPolicyId: setting.id,
      bannerType: policyName(setting),
      contentId: host.flags().contentId || "",
      domain: location.hostname,
      portalId: setting.portalId,
      ...more,
    });
    const send = async () => {
      await fetch(`${api}/activity/${kind}`, {
        body,
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal,
      });
    };
    void quietly(send());
  };
  const tellGoogle = ({ advertisement, analytics }: ConsentChoice) => {
    const ads = advertisement ? "granted" : "denied";
    host.google({
      ad_personalization: ads,
      ad_storage: ads,
      ad_user_data: ads,
      analytics_storage: analytics ? "granted" : "denied",
    });
  };
  /** Tell Google the choice that applies once the location is known. */
  const forwardToGoogle = async () => {
    if (place === undefined) {
      if (isDeclined()) {
        // Google may hear a refusal wherever the visitor is.
        tellGoogle(new HubSpotConsent(false).categories);
        return;
      }
      placeWork ??= locate();
      const found = await placeWork;
      if (signal.aborted || isDeclined()) {
        return;
      }
      setPlace(found);
    }
    const { country } = readPlace(place);
    const isOutside = country !== undefined && !strictCountries.has(country);
    if (
      consent &&
      (isOutside || (setting && optInPolicies.has(setting.policy)))
    ) {
      tellGoogle(consent.categories);
    }
  };
  /** Make a choice the current one. The answer tells whether it still is. */
  const adopt = (next: HubSpotConsent, reason: ConsentBasis) => {
    turn += 1;
    const own = turn;
    basis = reason;
    consent = next;
    return () => own === turn && !signal.aborted;
  };
  const announce = (current: HubSpotConsent, isCurrent: () => boolean) => {
    for (const listener of consentListeners) {
      if (!isCurrent()) {
        return;
      }
      tell(listener, current.getSafeCopy());
    }
  };

  const hide = () => {
    for (const panel of parent?.children ?? []) {
      panel.classList.add("hs-hidden");
      if (panel instanceof HTMLElement) {
        panel.style.setProperty("display", "none", "important");
      }
    }
  };
  const keepChoice = (choice: HubSpotConsent) => {
    if (
      setting &&
      !isTest &&
      !silentPolicies.has(setting.policy) &&
      setting.policy !== policies.notify
    ) {
      cookies.save(choiceCookie, choice.toCookieString());
    }
  };
  /** Follow a choice. Reports false once a listener of the page has made another one. */
  const apply = (
    next: HubSpotConsent,
    {
      basis: reason = "answer",
      forward = true,
      persist = true,
      report = true,
    }: ConsentEffects = {}
  ) => {
    if (signal.aborted) {
      return false;
    }
    const isCurrent = adopt(next, reason);
    hide();
    if (persist) {
      keepChoice(next);
    }
    if (isTest) {
      return true;
    }
    if (report) {
      host.report(
        next.hasAnalyticsConsent()
          ? "trackApproveCookieConsent"
          : "trackDeclineCookieConsent"
      );
    }
    announce(next, isCurrent);
    if (next.adsHasChangedToFalse() && !consent?.categories.advertisement) {
      cookies.removeMeta();
    }
    if (!isCurrent()) {
      return false;
    }
    if (usesGoogle && forward) {
      void quietly(forwardToGoogle());
    }
    if (report) {
      const { advertisement, analytics, functionality } = next.categories;
      activity("click", {
        consentAdvertisement: advertisement,
        consentAllowed: next.allowed,
        consentAnalytics: analytics,
        consentFunctionality: functionality,
      });
    }
    return true;
  };

  const look = (current: BannerSetting) => {
    const custom = current.isWildcard ? wildcardLook : ownLook;
    return custom ? customLook(custom) : simpleLook(current);
  };
  const loadFont = () => {
    const family = textOf(ownLook?.fontFamily) ?? "Lato";
    if (
      host.webFonts &&
      !localFonts.has(family.toLowerCase()) &&
      !document.querySelector(".hs-banner-google-font")
    ) {
      const link = node("link", {
        class: "hs-banner-google-font",
        href: `https://fonts.googleapis.com/css2?family=${family}:ital,wght@0,400;0,700;1,400&display=swap`,
        rel: "stylesheet",
      });
      document.head.append(link);
      signal.addEventListener("abort", () => link.remove(), { once: true });
    }
  };
  const hasObjection = () => {
    if (!setting?.gpc.enabled) {
      return false;
    }
    const pretended = testValue("_hsGpcSignal");
    if (pretended !== undefined) {
      return pretended.toUpperCase() === "TRUE";
    }
    return (
      "globalPrivacyControl" in navigator &&
      Boolean(navigator.globalPrivacyControl)
    );
  };
  const render = (current: BannerSetting) => {
    const options = { look: look(current), setting: current, signal };
    loadFont();
    if (hasObjection()) {
      parent = gpcBanner(options, () => {
        hide();
        cookies.save(gpcCookie, "true");
      });
    } else {
      const change = (choice: ConsentChoice) => {
        const next = consent ?? new HubSpotConsent(false);
        next.change(choice);
        apply(next);
        if (!choice.analytics && optInPolicies.has(current.policy)) {
          cookies.removeAnalytics();
        }
      };
      const changeAll = (value: boolean) =>
        change({
          advertisement: value,
          analytics: value,
          functionality: value,
        });
      const dismiss = () => {
        hide();
        cookies.save(noticeCookie, "true");
      };
      const isNotice = current.policy === policies.notify;
      parent = consentBanner({
        ...options,
        actions: {
          acceptAll: () => (isNotice ? dismiss() : changeAll(true)),
          choose: change,
          close: () => {
            if (optInPolicies.has(current.policy)) {
              hide();
            } else if (isNotice) {
              dismiss();
            } else {
              changeAll(true);
            }
          },
          declineAll: () => changeAll(false),
        },
        current: () =>
          (consent ?? new HubSpotConsent(false)).getSafeCopy().categories,
      });
    }
    metrics.rawPerfMetrics.bannerRendered = true;
    activity("view");
  };
  const restore = () => {
    const saved = cookies.get(choiceCookie);
    if (!saved) {
      return false;
    }
    const choice = HubSpotConsent.fromCookie(saved);
    apply(choice, { persist: false, report: false });
    if (!choice.hasAnalyticsConsent()) {
      cookies.removeAnalytics();
    }
    return true;
  };
  /** Permit everything without asking, unless a command has refused it before. */
  const permitAll = (effects: ConsentEffects) =>
    !isRevoked && apply(new HubSpotConsent(true), effects);
  /** Whether the settings of the banner no longer decide. */
  const isSettled = () =>
    signal.aborted || isSet || host.flags().isDisabled === true;
  const choosePolicy = (current: BannerSetting) => {
    const { policy } = current;
    if (hasObjection()) {
      metrics.rawPerfMetrics.usesGpc = true;
      apply(new HubSpotConsent(false), { persist: false, report: false });
      if (!isSettled() && !cookies.get(gpcCookie)) {
        render(current);
      }
    } else if (policy === policies.noCookies) {
      apply(new HubSpotConsent(false), { basis: "notice", report: false });
    } else if (optInPolicies.has(policy)) {
      if (!restore()) {
        apply(new HubSpotConsent(false), {
          basis: "notice",
          forward: false,
          persist: false,
          report: false,
        });
        if (!isSettled()) {
          render(current);
        }
      }
    } else if (optOutPolicies.has(policy)) {
      if (!restore() && permitAll({ persist: false, report: false })) {
        render(current);
      }
    } else if (
      permitAll({ persist: false, report: false }) &&
      policy === policies.notify &&
      !cookies.get(noticeCookie)
    ) {
      render(current);
    }
  };
  const decide = () => {
    if (isSettled()) {
      return;
    }
    metrics.rawPerfMetrics.numSettings = settings.length;
    setting = matchSetting(settings, location.pathname, readPlace(place));
    if (!setting) {
      permitAll({ report: false });
      return;
    }
    for (const listener of settingsListeners) {
      tell(listener, describeSetting(setting));
    }
    if (isSettled()) {
      return;
    }
    metrics.rawPerfMetrics.matchedBannerType = setting.policy;
    if (host.flags().isScanned && !silentPolicies.has(setting.policy)) {
      permitAll({ report: false });
      return;
    }
    choosePolicy(setting);
  };

  const methods = {
    addCookieDomain: (domain: string) => cookies.addDomain(domain),
    /** Hear every choice, and the current one at once. */
    addPrivacyConsentListener(listener: ConsentListener) {
      // A listener that answers with another choice hears that one as well.
      consentListeners.push(listener);
      if (consent) {
        tell(listener, consent.getSafeCopy());
      }
    },
    addPrivacySettingsListener(listener: SettingsListener) {
      if (setting) {
        tell(listener, describeSetting(setting));
      }
      settingsListeners.push(listener);
    },
    hideBanner: hide,
    /** Forget the choice and the visitor, and refuse everything from now on. */
    revokeCookieConsent() {
      isRevoked = true;
      forgetVisitor();
      host.report("trackRevokeCookieConsent");
      apply(new HubSpotConsent(false), { report: false });
    },
    setBannerSettings(all: Fields) {
      settings.push(
        ...listOf(all[location.hostname]).map((entry) => readSetting(entry)),
        ...listOf(all[wildcardHost()]).map((entry) => readSetting(entry, true))
      );
    },
    setBusinessUnitId(id: number) {
      businessUnit = id;
    },
    setCookiesToSubdomain: (value: boolean) => cookies.setHostOnly(value),
    setCustomizationSettings(all: Fields) {
      ownLook = readLook(all[location.hostname]);
      wildcardLook = readLook(all[wildcardHost()]);
      if (parent && setting) {
        parent.setAttribute("style", look(setting));
      }
    },
    setGeoLocation: setPlace,
    /** Apply the choice of another consent tool, which then replaces the banner. */
    setHubSpotConsent(choice: ConsentChoice | Fields) {
      isSet = true;
      const next = HubSpotConsent.of(choice);
      const isStart = host.isStart(choice);
      const isCurrent = adopt(next, isStart ? "start" : "answer");
      hide();
      if (!isStart && !next.hasAnalyticsConsent()) {
        forgetVisitor();
      }
      announce(next, isCurrent);
    },
    setUseGeoLocation() {
      usesLocation = true;
    },
    setUseSecureCookies: (value: boolean) => cookies.setSecure(value),
    showBanner() {
      if (!setting || silentPolicies.has(setting.policy)) {
        return;
      }
      if (!parent) {
        render(setting);
      }
      const panel = parent?.children[1] ?? parent?.children[0];
      if (panel instanceof HTMLElement) {
        panel.classList.remove("hs-hidden");
        panel.style.removeProperty("display");
      }
    },
    useGoogleConsentModeV2() {
      if (!usesGoogle) {
        usesGoogle = true;
        if (consent) {
          void quietly(forwardToGoogle());
        }
      }
    },
  };

  return {
    /** Why the current choice applies. */
    get basis() {
      return basis;
    },
    get consent() {
      return consent?.getSafeCopy();
    },
    methods,
    metrics,
    /** Follow a refusal that a later choice has replaced. */
    outdated(choice: ConsentChoice | Fields) {
      if (!host.isStart(choice)) {
        const refused = HubSpotConsent.of(choice);
        if (!refused.hasAnalyticsConsent()) {
          forgetVisitor();
        }
        host.forget(refused);
      }
    },
    /** Apply a command of the `_hsp` queue. */
    run(command: PrivacyCommand) {
      const [name, input] = command;
      switch (name) {
        case "addPrivacyConsentListener": {
          methods.addPrivacyConsentListener(input);
          break;
        }
        case "addPrivacySettingsListener": {
          methods.addPrivacySettingsListener(input);
          break;
        }
        case "setApiBaseUrl": {
          if (bannerHost.test(input)) {
            api = input;
          }
          break;
        }
        case "setBannerSettings":
        case "setCustomizationSettings": {
          methods[name](input);
          break;
        }
        case "addCookieDomain":
        case "setGeoLocation": {
          methods[name](input);
          break;
        }
        case "setCookiesToSubdomain":
        case "setUseSecureCookies": {
          methods[name](input);
          break;
        }
        case "setBusinessUnitId": {
          methods.setBusinessUnitId(input);
          break;
        }
        case "setHubSpotConsent": {
          methods.setHubSpotConsent(input);
          break;
        }
        case "addEnabledFeatureGates": {
          break;
        }
        default: {
          methods[name]();
        }
      }
    },
    /** Choose the banner for this page. `drain` applies the waiting commands. */
    start(drain?: () => void) {
      whenParsed(signal, () => {
        metrics.rawPerfMetrics.bannerStartAt = timeNow();
        if (!host.flags().isChosen) {
          for (const name of retiredCookies) {
            if (cookies.get(name)) {
              cookies.remove(name);
            }
          }
        }
        drain?.();
        hasDrained = true;
        checkPlace();
        const finish = () => {
          decide();
          metrics.rawPerfMetrics.bannerReadyAt = timeNow();
          document.dispatchEvent(new CustomEvent("hsCookieBannerLoaded"));
        };
        // No banner needs the location after a choice of the page, or a full refusal.
        const { isChosen, isDisabled } = host.flags();
        const isRefused = consent?.isRefusal() === true;
        const isDecided =
          isChosen || (isSet && host.isStrict) || (isDisabled && isRefused);
        if (!usesLocation || isDecided) {
          finish();
          return;
        }
        metrics.rawPerfMetrics.geolocationRequestInCriticalPath = true;
        const continueWithPlace = async () => {
          const found = await locate();
          if (signal.aborted) {
            return;
          }
          setPlace(found);
          finish();
        };
        void quietly(continueWithPlace());
      });
    },
  };
};
export type Privacy = ReturnType<typeof createPrivacy>;
export type PrivacyMethods = Privacy["methods"];
