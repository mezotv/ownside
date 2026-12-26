import { consentGate, exposeGlobal } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";
import type { Value, Fields } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";

import type { AdsPage } from "./ads-networks.js";
import { cleanAddress, createAds } from "./ads.js";
import type { AdsOptions } from "./ads.js";
import { runAnalytics } from "./analytics-queue.js";
import type { AnalyticsCommand, AnalyticsEntry } from "./analytics-queue.js";
import { createTracker } from "./analytics.js";
import type { BehavioralEvent } from "./analytics.js";
import { countLost } from "./arrival.js";
import { startCallsToAction } from "./calls-to-action.js";
import type { CtaPage } from "./calls-to-action.js";
import type { ChatSettings } from "./chat-api.js";
import { chatCookieNames } from "./chat-cookies.js";
import { startChat } from "./chat.js";
import type { ChatPage } from "./chat.js";
import {
  forgetCollectedForms,
  startCollectedForms,
} from "./collected-forms.js";
import type { CollectedFormsOptions } from "./collected-forms.js";
import { createEmbeds } from "./embed-page.js";
import { forgetAnswers } from "./embed-recall.js";
import { createFormVisitor } from "./forms-visitor.js";
import { createForms } from "./forms.js";
import type { FormsSettings } from "./forms.js";
import { hostsOf, isFromHubSpot } from "./hosts.js";
import { argumentsOf } from "./page.js";
import { HubSpotConsent } from "./privacy-consent.js";
import type { ConsentChoice } from "./privacy-consent.js";
import {
  forgetIdentity,
  forgetVisitor,
  removeEverywhere,
} from "./privacy-cookies.js";
import type { BannerMetrics } from "./privacy-metrics.js";
import { runPrivacy } from "./privacy-queue.js";
import { createPrivacy } from "./privacy.js";
import type { ConsentBasis, ConsentReport, PrivacyCommand } from "./privacy.js";
import { pushEach } from "./queues.js";
import { startSurveys } from "./surveys.js";
import type { SurveyPage } from "./surveys.js";

export interface HubSpotOptions {
  /** Load the ad pixels that the account manages in HubSpot. Off by default. */
  ads?: AdsOptions;
  /** Settings of the account's tracking code, and commands to run at the start. */
  analytics?: readonly AnalyticsEntry[];
  /** Settings of the account's cookie banner, as commands of the `_hsp` queue. */
  banner?: readonly PrivacyCommand[];
  /**
   * Show the calls to action of the account: dialogs, banners, buttons and content in the
   * page. Their pages load from HubSpot into frames. Defaults to false.
   */
  callsToAction?: boolean;
  /**
   * Show the chat of the account, which HubSpot hosts in a frame. It needs consent for
   * functionality. Pass settings to change it. Defaults to false.
   */
  chat?: ChatSettings | boolean;
  /** Report presses of links and buttons. Defaults to true. */
  clicks?: boolean;
  /**
   * Send the answers of forms that HubSpot does not own. Off by default, because it
   * reads what visitors enter. Name the part of the page that it may read.
   */
  collectedForms?: CollectedFormsOptions;
  /**
   * What the visitor permits. It replaces HubSpot's cookie banner. Without it, the
   * banner settings decide. Without either, everything is permitted.
   */
  consent?: ConsentChoice;
  /**
   * Send page views without cookies before and despite a refusal, as HubSpot does. By
   * default, nothing is sent until the visitor permits analytics.
   */
  cookieless?: boolean;
  /**
   * The domain for HubSpot's cookies, such as `example.com`, where your subdomains share
   * visitors. An account's own script names it. Without it, cookies stay on this host.
   */
  cookieDomain?: string;
  /** Keep HubSpot's notes for its support staff in two page globals. Defaults to false. */
  diagnostics?: boolean;
  /**
   * Provide an ID of the browser. HubSpot derives one from its features, and needs it to
   * recognize visitors on the other sites of an account.
   */
  fingerprint?: () => string | undefined;
  /**
   * Show forms that the account built in HubSpot, through `hbspt.forms.create()` or the
   * `forms` of the client. They need consent for functionality. Defaults to false.
   */
  forms?: FormsSettings | boolean;
  /**
   * The address at which the visitor arrived, if the page has changed its address since.
   * HubSpot reads the campaign from it.
   */
  initialUrl?: string;
  /** Report the first page view. Defaults to true. */
  pageView?: boolean;
  /** Your Hub ID. */
  portalId: number | string;
  /** The region of the account, such as `na1` or `eu1`. */
  region?: string;
  /**
   * Show the feedback surveys of the account. HubSpot hosts them in frames. Defaults to
   * false.
   */
  surveys?: boolean;
  /** Load the fonts of the cookie banner and of forms from Google Fonts. Defaults to false. */
  webFonts?: boolean;
}

/** The page globals that HubSpot's scripts share. */
export interface HubSpotPage extends AdsPage, ChatPage, CtaPage, SurveyPage {
  __hsIdentityTrace?: { e: number; t: number }[];
  __hsInitialUrl?: string;
  __hsPixelLog?: { k: Value; t: number; u: string }[];
  __hsReferrer?: string;
  __hsSeedRecovery?: number;
  __hsUserToken?: string;
  _hsScanningMode?: boolean;
  /** Marks of HubSpot's scripts, which start only one copy on a page. */
  _hspb_loaded?: boolean;
  _hspb_ran?: boolean;
  _hstc_loaded?: boolean;
  _hstc_ran?: boolean;
  _hsp?: PrivacyCommand[];
  _hsq?: AnalyticsEntry[];
  disableHubSpotCookieBanner?: boolean;
  hsCookieBanner?: BannerMetrics;
  hubspotutk?: string;
}

/** The global of HubSpot's newer form embed, which a page may load by itself. */
interface FormsPage {
  HubSpotFormsV4?: {
    getFormFromEvent: (event: Event) => {
      getConversionId: () => string;
      getFormId: () => string;
    };
  };
}

const keepNotes = (page: HubSpotPage) => ({
  sent(kind: Value, address: string) {
    page.__hsPixelLog ??= [];
    page.__hsPixelLog.push({ k: kind, t: Date.now(), u: address });
    if (page.__hsPixelLog.length > 10) {
      page.__hsPixelLog.splice(1, page.__hsPixelLog.length - 10);
    }
  },
  trace(code: number) {
    page.__hsIdentityTrace ??= [];
    if (page.__hsIdentityTrace.length < 50) {
      page.__hsIdentityTrace.push({ e: code, t: Date.now() });
    }
  },
});
/** Run a task as soon as the page and its pictures have loaded. */
const whenLoaded = (signal: AbortSignal, task: () => void) => {
  if (document.readyState === "complete") {
    task();
  } else {
    window.addEventListener("load", task, { once: true, signal });
  }
};
const readForms = (forms: FormsSettings | boolean = false) =>
  forms === true ? {} : forms;
const permitsChat = ({ allowed, categories }: HubSpotConsent) =>
  allowed || categories.functionality;
const readChoice = (choice?: ConsentChoice) =>
  choice && HubSpotConsent.of(choice).categories;
const readPortal = (value: number | string) => {
  const id = String(value)
    .trim()
    .replace(/^0+(?=\d)/u, "");
  if (!/^\d+$/u.test(id)) {
    throw new TypeError("A numeric Hub ID is required");
  }
  return id;
};

/** Note how the visitor arrived, for every script that wants to know. */
const readArrival = (page: HubSpotPage, initialUrl?: string) => {
  page.__hsReferrer ||= document.referrer;
  if (initialUrl) {
    const lost = countLost(initialUrl, location.href);
    if (lost !== undefined) {
      page.__hsSeedRecovery = lost;
      page.__hsInitialUrl ||= initialUrl;
    }
  }
  page.__hsInitialUrl ||= location.href;
};

export const createCore = (options: HubSpotOptions, page: HubSpotPage) => {
  const portalId = readPortal(options.portalId);
  const hosts = hostsOf(options.region);
  const controller = new AbortController();
  const { signal } = controller;
  const { cookieless = false, webFonts = false } = options;
  readArrival(page, options.initialUrl);
  page._hsq ??= [];
  page._hsp ??= [];
  const { _hsp: privacyQueue, _hsq: analyticsQueue } = page;
  // HubSpot's own script may run already. It then takes the commands of the queues.
  const isTracked = page._hstc_ran === true;
  const hasBanner = page._hspb_ran === true;
  let isTracking = false;
  let hasChoice = false;
  let isStarting = true;
  const startChoice = readChoice(options.consent);
  /** Commands that came before a refusal. They may wait for a later permission. */
  let early: ReadonlySet<AnalyticsEntry> | undefined;
  const late = new WeakSet<AnalyticsEntry>();
  const noteChoice = (isAllowed: boolean) => {
    if (cookieless) {
      return;
    }
    if (!isAllowed) {
      early ??= new Set(analyticsQueue);
    } else if (early) {
      for (const entry of analyticsQueue) {
        if (entry instanceof Object && !early.has(entry)) {
          late.add(entry);
        }
      }
      early = undefined;
    }
  };

  const report = (action: ConsentReport) => {
    // A refusal is a reason to send nothing, rather than to send a report about it.
    if (cookieless || (isTracking && action === "trackApproveCookieConsent")) {
      analyticsQueue.push([action]);
    }
  };
  /**
   * Remove what this and earlier visits stored, whichever parts are on now. A start without
   * consent removes nothing, and a banner that still asks removes only the visitor ID.
   */
  const forget = (choice: HubSpotConsent, basis: ConsentBasis) => {
    if (basis === "start") {
      return;
    }
    if (!choice.hasAnalyticsConsent()) {
      forgetIdentity();
      if (basis === "answer") {
        forgetCollectedForms();
      }
      if (!cookieless) {
        Reflect.deleteProperty(page, "__hsUserToken");
      }
    }
    if (basis === "answer" && !permitsChat(choice)) {
      removeEverywhere(chatCookieNames);
      forgetAnswers();
    }
  };
  const refuse = (choice: HubSpotConsent) => {
    if (!choice.hasAnalyticsConsent()) {
      forgetVisitor();
    }
    forget(choice, "answer");
  };
  /** Pass a command to the banner. After dispose, a refusal still deletes. */
  const sendPrivacy = (...command: PrivacyCommand) => {
    if (!signal.aborted) {
      privacyQueue.push(command);
    } else if (command[0] === "setHubSpotConsent") {
      refuse(HubSpotConsent.of(command[1]));
    } else if (command[0] === "revokeCookieConsent") {
      refuse(new HubSpotConsent(false));
    }
  };
  const onConsent = (listener: (choice: HubSpotConsent) => void) =>
    sendPrivacy("addPrivacyConsentListener", (choice: HubSpotConsent) => {
      if (!signal.aborted) {
        listener(choice);
      }
    });
  const privacy = createPrivacy({
    endpoint: hosts.banner,
    flags: () => ({
      contentId:
        textOf(fieldsOf(page.hsVars).page_id) ??
        numberOf(fieldsOf(page.hsVars).page_id),
      isChosen: hasChoice,
      isDisabled:
        hasChoice ||
        page.disableHubSpotCookieBanner === true ||
        listOf(page.disabledHsPopups).includes("PRIVACY"),
      isScanned: Boolean(page._hsScanningMode),
    }),
    forget: (choice) => forget(choice, "answer"),
    google(choice) {
      const layer: AdsPage & Window = window;
      layer.dataLayer ??= [];
      layer.dataLayer.push(argumentsOf("consent", "update", { ...choice }));
    },
    isStart: (choice) => choice === startChoice,
    isStrict: !cookieless,
    report,
    signal,
    webFonts,
  });
  const basisOf = (): ConsentBasis => {
    if (hasBanner) {
      return isStarting ? "start" : "answer";
    }
    return privacy.basis;
  };
  const tracker = createTracker({
    fingerprint: () => options.fingerprint?.(),
    first: () => ({ referrer: page.__hsReferrer, url: page.__hsInitialUrl }),
    isAllowed: () =>
      !signal.aborted &&
      (cookieless || privacy.consent?.hasAnalyticsConsent() === true),
    keepsCookies: () => basisOf() === "start",
    oldVisitorId: () => page.hubspotutk,
    privacy: {
      addPrivacyConsentListener: (listener) =>
        sendPrivacy("addPrivacyConsentListener", listener),
      addPrivacySettingsListener: (listener) =>
        sendPrivacy("addPrivacySettingsListener", listener),
      revokeCookieConsent: () => sendPrivacy("revokeCookieConsent"),
    },
    recovered: () => page.__hsSeedRecovery,
    signal,
    token: {
      get: () => page.__hsUserToken,
      set(id) {
        if (cookieless || privacy.consent?.hasAnalyticsConsent()) {
          page.__hsUserToken = id;
        }
      },
    },
    trackingDomain: hosts.tracking,
    ...(options.diagnostics && { notes: keepNotes(page) }),
  });
  const track = () => {
    if (!isTracking && !isTracked) {
      isTracking = true;
      whenLoaded(signal, () =>
        runAnalytics(tracker, analyticsQueue, {
          clicks: options.clicks ?? true,
          isLate: (entry) => late.has(entry),
          signal,
        })
      );
    }
  };
  const apply = (choice: ConsentChoice) => {
    hasChoice = true;
    const next = HubSpotConsent.of(choice);
    noteChoice(next.hasAnalyticsConsent());
    // The queue may still wait for the page, and a later choice may replace this one.
    refuse(next);
    sendPrivacy("setHubSpotConsent", next.categories);
  };
  const startAds = (ads: AdsOptions) => {
    cleanAddress();
    if (listOf(page.disabledHsPopups).includes("ADS")) {
      return;
    }
    // The scripts of ad networks find their queues on the page.
    const adPage: AdsPage & FormsPage & Window = window;
    if (adPage.PIXELS_RAN) {
      return;
    }
    // HubSpot's own script does nothing on a page with this mark.
    signal.addEventListener("abort", exposeGlobal(adPage, "PIXELS_RAN", true), {
      once: true,
    });
    const pixels = createAds({
      endpoint: hosts.api,
      open: (network, own) => ads.start?.(network, own),
      page: adPage,
      portalId,
      reload: () => location.reload(),
      signal,
    });
    onConsent(({ categories }) => pixels.consent(categories.advertisement));
    analyticsQueue.push(["addUserTokenListener", pixels.visitor]);
    window.addEventListener(
      "message",
      (event: MessageEvent<Value>) => {
        if (!isFromHubSpot(event, hosts, portalId)) {
          return;
        }
        const { data: detail, eventName, type } = fieldsOf(event.data);
        const { conversionId, formGuid, formId } = fieldsOf(detail);
        const isForm =
          type === "hsFormCallback" && eventName === "onFormSubmitted";
        const isAction =
          type === "hsCallsToActionCallback" &&
          eventName === "onCallToActionFormSubmitted";
        const form = isAction ? formId : formGuid;
        if ((isForm || isAction) && form) {
          pixels.submitted({
            conversionId: String(conversionId ?? ""),
            formGuid: String(form),
          });
        }
      },
      { signal }
    );
    window.addEventListener(
      "hs-form-event:on-submission:success",
      (event) => {
        const form = adPage.HubSpotFormsV4?.getFormFromEvent(event);
        if (form) {
          pixels.submitted({
            conversionId: form.getConversionId(),
            formGuid: form.getFormId(),
          });
        }
      },
      { signal }
    );
  };

  const startCalls = () => {
    const gate = consentGate((allowed) => {
      // The tracker knows the visitor by the time that it runs this.
      analyticsQueue.push(() => {
        void startCallsToAction(
          {
            api: hosts.calls,
            facts: tracker.facts,
            isTrusted: (event) => isFromHubSpot(event, hosts, portalId),
            page,
            portalId,
            region: options.region ?? "na1",
            replaced: tracker.methods.refreshPageHandlers,
            sites: hosts.sites(portalId),
            track(command) {
              // SAFETY: Frames send commands of the same queue.
              analyticsQueue.push(command as AnalyticsCommand);
            },
          },
          allowed
        );
      });
    });
    onConsent((choice) => gate.consent(choice.hasAnalyticsConsent()));
    signal.addEventListener("abort", gate.dispose, { once: true });
  };
  const startFeedback = () => {
    const gate = consentGate((allowed) =>
      startSurveys(
        {
          app: hosts.app,
          page,
          portalId,
          region: options.region ?? "na1",
          track: (activity) =>
            analyticsQueue.push(["trackFeedbackView", activity]),
          whenKnown: (task) =>
            analyticsQueue.push([
              "addCookieListener",
              (value: string | null) => {
                const [, visitor] = String(value ?? "").split(".");
                if (visitor && !allowed.aborted) {
                  task(visitor);
                }
              },
            ]),
        },
        allowed
      )
    );
    onConsent((choice) => gate.consent(choice.hasAnalyticsConsent()));
    signal.addEventListener("abort", gate.dispose, { once: true });
  };
  const startConversations = (settings: ChatSettings) => {
    let tell: ((isAllowed: boolean) => void) | undefined;
    const gate = consentGate((allowed) => {
      const begin = () => {
        if (allowed.aborted) {
          return;
        }
        startChat(
          {
            api: hosts.chat,
            app: hosts.app,
            knowsVisitor: () =>
              privacy.consent?.hasAnalyticsConsent() ?? cookieless,
            onConsent(listener) {
              tell = listener;
              listener(true);
            },
            onVisitor: (listener) =>
              analyticsQueue.push(["addUserTokenListener", listener]),
            page,
            portalId,
            settings,
          },
          allowed
        );
      };
      if (isTracking || isTracked) {
        // The tracker knows the visitor by the time that it runs this.
        analyticsQueue.push(begin);
      } else {
        begin();
      }
    });
    onConsent((choice) => {
      const isAllowed = permitsChat(choice);
      tell?.(isAllowed);
      gate.consent(permitsChat(privacy.consent ?? choice));
    });
    signal.addEventListener("abort", gate.dispose, { once: true });
  };
  const startEmbeds = (settings: FormsSettings | false) => {
    if (!settings) {
      return;
    }
    const { allow, visitor } = createFormVisitor({
      facts: tracker.facts,
      queue: analyticsQueue,
    });
    const embeds = createForms({
      hsVars: () => fieldsOf(page.hsVars),
      region: options.region,
      settings,
      visitor,
      webFonts,
    });
    const newer = createEmbeds({
      captcha: settings.captcha,
      hsVars: () => fieldsOf(page.hsVars),
      region: options.region,
      visitor,
    });
    const gate = consentGate((allowed) => {
      embeds.permit(allowed);
      if (!allowed.aborted) {
        newer.permit(allowed);
      }
    });
    onConsent((choice) => {
      allow(choice.hasAnalyticsConsent());
      // The page's fingerprint() may have made another choice in the meantime.
      gate.consent(permitsChat(privacy.consent ?? choice));
    });
    signal.addEventListener(
      "abort",
      () => {
        gate.dispose();
        embeds.removeForms();
      },
      { once: true }
    );
    return { ...embeds, newer };
  };
  const startForms = ({ scope }: CollectedFormsOptions) => {
    let visitor = "";
    const gate = consentGate((allowed) =>
      startCollectedForms({
        counters: hosts.forms,
        endpoint: hosts.collected,
        pageId: () => fieldsOf(page.hsVars).page_id,
        portalId,
        scope,
        signal: allowed,
        utk: () => visitor || readCookie("hubspotutk") || "",
      })
    );
    analyticsQueue.push([
      "addUserTokenListener",
      (id: string) => {
        visitor = id;
      },
    ]);
    onConsent((choice) => gate.consent(choice.hasAnalyticsConsent()));
    signal.addEventListener("abort", gate.dispose, { once: true });
  };

  const shareCookies = (name?: string) => {
    if (name) {
      const domain = `.${name.replace(/^\./u, "")}`;
      analyticsQueue.push(["addHashedCookieDomain", domain]);
      privacyQueue.push(["addCookieDomain", domain]);
    }
  };
  shareCookies(options.cookieDomain);
  analyticsQueue.push(["setPortalId", Number(portalId)]);
  if (options.pageView ?? true) {
    analyticsQueue.push(["trackPageView"]);
  }
  pushEach(analyticsQueue, options.analytics ?? []);
  pushEach(privacyQueue, options.banner ?? []);
  if (cookieless) {
    track();
  } else {
    onConsent((choice) => {
      const isAllowed = choice.hasAnalyticsConsent();
      if (isAllowed || basisOf() !== "notice") {
        noteChoice(isAllowed);
      }
      if (isAllowed) {
        track();
      }
    });
  }
  if (options.ads) {
    startAds(options.ads);
  }
  const { callsToAction, chat, collectedForms, surveys } = options;
  if (callsToAction) {
    startCalls();
  }
  if (chat) {
    startConversations(chat === true ? {} : chat);
  }
  if (collectedForms) {
    startForms(collectedForms);
  }
  if (surveys) {
    startFeedback();
  }
  const embeds = startEmbeds(readForms(options.forms));
  onConsent((choice) => forget(choice, basisOf()));
  if (startChoice) {
    hasChoice = true;
    noteChoice(HubSpotConsent.of(startChoice).hasAnalyticsConsent());
    sendPrivacy("setHubSpotConsent", startChoice);
  }
  if (!hasBanner) {
    runPrivacy(privacy, privacyQueue, signal);
  }
  isStarting = false;
  return {
    client: {
      /** Run commands of the `_hsq` queue. */
      analytics(...command: AnalyticsCommand) {
        analyticsQueue.push(command);
      },
      /** Apply the choice of a visitor. A refusal removes HubSpot's cookies. */
      consent: apply,
      dispose() {
        controller.abort();
      },
      /** Show the account's forms and find them again. Only with the `forms` option. */
      forms: embeds && {
        ...embeds.methods,
        create: embeds.create,
        /** The forms of HubSpot's newer editor. */
        newer: embeds.newer.methods,
      },
      identify(values: Fields) {
        analyticsQueue.push(["identify", values]);
      },
      /** Run commands of the `_hsp` queue. */
      privacy: sendPrivacy,
      /** Open the cookie banner again. */
      showBanner: () => sendPrivacy("showBanner"),
      trackEvent(event: BehavioralEvent) {
        analyticsQueue.push(["trackCustomBehavioralEvent", event]);
      },
      /** Report a page view. Pass the path in a single-page site. */
      trackPageView(path?: string) {
        if (path !== undefined) {
          analyticsQueue.push(["setPath", path]);
        }
        analyticsQueue.push(["trackPageView"]);
      },
    },
    embeds,
    privacy,
    signal,
  };
};
