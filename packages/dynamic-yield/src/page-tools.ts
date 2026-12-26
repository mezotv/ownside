import { later } from "@ownside/core/client";
import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AudienceItem } from "./audiences.js";
import { isMatch } from "./audiences.js";
import { checkCondition } from "./conditions.js";
import { createCoreTools } from "./core-tools.js";
import { cookieBytes } from "./detect.js";
import { createDomTools } from "./dom-tools.js";
import { random } from "./hashes.js";
import { slideFor } from "./legacy-units.js";
import { matches } from "./matchers.js";
import type { Overlays } from "./overlay.js";
import type { Attribution } from "./reports.js";
import { scriptVersion } from "./reports.js";
import type { Rules } from "./rules.js";
import type { Runtime } from "./runtime.js";
import { showSlider } from "./slider.js";
import type { Slide } from "./slider.js";
import { siteDomain } from "./storage.js";
import type { PageEntryOptions, PagePlace, SiteStorage } from "./storage.js";
import {
  agentTools,
  byteLength,
  createVisitorIds,
  generateHash,
  hashTools,
  memoTools,
  stringTools,
  urlTools,
} from "./text-tools.js";
import type { Units } from "./units.js";

const cookieLimit = 3200;
const ownCookies = new Set(["_dyexps", "_dy_att_exps"]);

const createCookies = ({ signal }: Runtime) => ({
  get(name: string, decode = false) {
    const value = cookieEntries().find(
      ([key]) => key.toLowerCase() === name.toLowerCase()
    )?.[1];
    if (!(decode && value)) {
      return value;
    }
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  },
  remove(name: string, path?: string, domain = location.hostname) {
    if (!signal.aborted) {
      writeCookie(
        name,
        "",
        `max-age=0${path ? `;path=${path}` : ""};domain=${domain}`
      );
    }
  },
  set(
    name: string,
    value: string,
    days?: number,
    path?: string,
    domain?: string,
    maxAge?: number,
    secure?: boolean,
    sameSite?: string
  ) {
    if (
      signal.aborted ||
      byteLength(value) > cookieLimit ||
      ownCookies.has(value)
    ) {
      return;
    }
    const expires = new Date();
    expires.setDate(expires.getDate() + Number(days ?? 0));
    writeCookie(
      name,
      encodeURIComponent(value),
      [
        ...(days ? [`expires=${expires.toUTCString()}`] : []),
        ...(maxAge ? [`max-age=${maxAge}`] : []),
        ...(path ? [`path=${path}`] : []),
        `domain=${domain || location.hostname}`,
        ...(secure ? ["secure"] : []),
        ...(sameSite ? [`SameSite=${sameSite}`] : []),
      ].join(";")
    );
  },
});

const isAvailable = (place: PagePlace) =>
  place === "cookieStorage" ? navigator.cookieEnabled : true;
const listed = (places: PagePlace | PagePlace[]) => [places].flat();
const createStorageTools = ({ page }: SiteStorage) => ({
  enabled: isAvailable,
  get: (name: string, places?: PagePlace | PagePlace[]) =>
    places ? page.read(name, listed(places)) : null,
  getSecondLevelDomain: () => siteDomain(),
  getTotalCookieSize: cookieBytes,
  remove(
    name: string,
    places: PagePlace | PagePlace[],
    options: PageEntryOptions = {}
  ) {
    page.write(name, null, listed(places), options);
  },
  set(
    name: string,
    value: string,
    places: PagePlace | PagePlace[],
    options: PageEntryOptions = {}
  ) {
    page.write(name, String(value), listed(places), options);
  },
});

const createConsentTools = ({ consent }: Runtime) => {
  const whenAllowed = () => {
    const { promise, resolve } = Promise.withResolvers<null>();
    consent.whenAllowed(() => resolve(null));
    return promise;
  };
  return {
    ActiveConsent: {
      addStatusToQueryParams: (address: string) =>
        consent.isOptedOut() ? `${address}&noConsent=true` : address,
      isInPreviewMode: consent.isForced,
      isUserOptOut: consent.isOptedOut,
      runWithActiveConsent: whenAllowed,
      updateConsentAcceptedStatus: consent.update,
    },
    Consent: { runWithConsent: consent.whenAllowed },
  };
};

const createConditionTools = (runtime: Runtime, rules: Rules) => ({
  Matcher: {
    match: (method: string, left: Value, right: Value, margin?: number) =>
      matches(method, left, right, margin),
  },
  asyncMatch: async (type: string, condition: Fields) =>
    await rules.checkOne(
      type === "_Evaluator" ? "_Async_Evaluator" : type,
      condition
    ),
  match: rules.checkNow,
  /** Conditions of audiences keep their negation apart, so it does not count here. */
  matchItem(item: AudienceItem, condition: Fields) {
    const { selectMethod } = condition;
    return item.type.startsWith("_")
      ? checkCondition(
          item.type,
          {
            ...condition,
            selectMethod:
              selectMethod === "not_equals" ? "equals" : selectMethod,
          },
          runtime
        )
      : isMatch(item, condition, runtime);
  },
});

type Listener = (...values: Value[]) => void;
/** `DYO.pubSub`, which is not the channel of `DY.API("sub")`. */
const createPubSub = ({ hooks }: Runtime) => {
  const topics = new Map<string, Map<string, Listener>>();
  let count = 0;
  return {
    off(token: string) {
      for (const listeners of topics.values()) {
        if (listeners.delete(token)) {
          return token;
        }
      }
      return false;
    },
    /** Returns whether anything ever listened to the topic. */
    pub(topic: string, values: Value[] = []) {
      const listeners = topics.get(topic);
      for (const listener of listeners?.values() ?? []) {
        try {
          listener(...values);
        } catch (error) {
          hooks.onError?.(`subscriber of ${topic}`, String(error));
        }
      }
      return listeners !== undefined;
    },
    sub(topic: string, listener: Listener) {
      count += 1;
      const token = String(count);
      const listeners = topics.get(topic) ?? new Map<string, Listener>();
      topics.set(topic, listeners.set(token, listener));
      return token;
    },
  };
};

type Found = NodeListOf<HTMLElement>;
const createWaiting = ({ signal }: Runtime) => {
  const waitForElement = (
    selector: string,
    onFound: (elements: Found) => void,
    least = 1,
    delay = 100,
    /** -1 never gives up. */
    repeats = -1,
    onDone?: (failure: Error | null, elements: Found | []) => void
  ) => {
    let state = "LOOPING";
    let looks = 0;
    let cancel: (() => void) | undefined;
    const look = () => {
      cancel = undefined;
      const elements = document.querySelectorAll<HTMLElement>(selector);
      looks += 1;
      if (elements.length >= least) {
        state = "FOUND";
        onFound(elements);
        onDone?.(null, elements);
      } else if (repeats === -1 || looks <= repeats) {
        cancel = later(signal, delay, look);
      } else {
        state = "NOT_FOUND";
        onDone?.(new Error("Element not found"), []);
      }
    };
    look();
    return {
      cancelWait() {
        const isWaiting = cancel !== undefined;
        cancel?.();
        cancel = undefined;
        return isWaiting;
      },
      count: () => looks,
      status: () => state,
    };
  };
  return {
    waitForElement,
    waitForElementAsync(
      selector: string,
      least?: number,
      delay?: number,
      repeats?: number
    ) {
      const { promise, reject, resolve } = Promise.withResolvers<Found | []>();
      waitForElement(
        selector,
        () => {
          // The next function gets the elements as well.
        },
        least,
        delay,
        repeats,
        (failure, elements) => {
          if (failure) {
            reject(failure);
          } else {
            resolve(elements);
          }
        }
      );
      return promise;
    },
  };
};

export interface SliderSettings {
  attributionProps?: Attribution | null;
  expId: number;
  height: number;
  scrollSpeed?: number;
  versionDataStr?: string;
  width: number;
}
export interface ImageSlide {
  id: number;
  image_click_url: string;
  image_click_url_target?: string;
  image_url: string;
}
const createSliders = ({ hooks, signal }: Runtime, units: Units) => {
  const show = (
    name: string,
    root: HTMLElement,
    settings: SliderSettings,
    slides: () => Slide[],
    legacy: boolean
  ) => {
    const { attributionProps, expId, height, scrollSpeed, versionDataStr } =
      settings;
    try {
      showSlider(
        root,
        slides(),
        {
          height,
          legacy,
          mark: {
            ...attributionProps,
            experiment: expId,
            variation: undefined,
            version: versionDataStr ?? null,
          },
          scrollSpeed: scrollSpeed ?? 0,
          width: settings.width,
        },
        { signal, units }
      );
    } catch (error) {
      hooks.onError?.(name, String(error));
    }
  };
  return {
    /** Images with links, one at a time. */
    renderSmartCarousel: (
      root: HTMLElement,
      settings: SliderSettings,
      slides: ImageSlide[]
    ) =>
      show(
        "renderSmartCarousel",
        root,
        settings,
        () =>
          slides.map(
            ({ id, image_click_url, image_click_url_target, image_url }) => ({
              element: slideFor(
                {
                  image_click_url,
                  image_click_url_target: image_click_url_target ?? "",
                  image_url,
                },
                settings.height
              ),
              id,
            })
          ),
        true
      ),
    /** Elements of the page, one at a time. */
    renderSmartTagSlider: (
      root: HTMLElement,
      settings: SliderSettings,
      slides: { element: HTMLElement; variation: number }[]
    ) =>
      show(
        "renderSmartTagSlider",
        root,
        settings,
        () =>
          slides.map(({ element, variation }) => ({ element, id: variation })),
        false
      ),
  };
};

const createSectionTools = ({ data, hosts, now, section }: Runtime) => {
  const getSectionFeature = (name: string) => {
    const feature = data.sectionFeatures?.[name];
    return feature && Object.hasOwn(feature, "enabled") ? feature : null;
  };
  return {
    accurateNow: now,
    getSectionConfigValue: (name: string) =>
      data.sectionConfig ? fieldsOf({ ...data.sectionConfig })[name] : null,
    getSectionFeature,
    hosts,
    isFeatureEnabled: (name: string) => getSectionFeature(name)?.enabled,
    oevals: data.oevals ?? {},
    oexps: data.oexps ?? {},
    otags: data.otags ?? {},
    section,
    sectionConfig: data.sectionConfig ?? {},
    sectionFeatures: data.sectionFeatures ?? {},
    version: scriptVersion,
  };
};

/** What the script offers to the code that an account writes in its templates. */
export const createPageTools = (
  runtime: Runtime,
  { overlays, rules, units }: { overlays: Overlays; rules: Rules; units: Units }
) => {
  const CoreUtils = createCoreTools(runtime);
  const StorageUtils = createStorageTools(runtime.storage);
  const sliders = createSliders(runtime, units);
  return {
    /** The members that `window.DY` has as well. */
    shared: { CoreUtils, StorageUtils, ...sliders },
    sliders,
    tools: {
      Conditions: createConditionTools(runtime, rules),
      CookiesAPI: createCookies(runtime),
      CoreUtils,
      DOM: createDomTools(runtime, CoreUtils),
      DYID: createVisitorIds(runtime.visitor),
      Memoize: memoTools,
      Overlay: { closeAll: overlays.closeAll },
      StorageUtils,
      StringUtils: stringTools,
      URLUtils: urlTools,
      UserUtils: { getDyid: runtime.visitor },
      dyhash: hashTools,
      generateHash,
      pubSub: createPubSub(runtime),
      random,
      userAgent: agentTools,
      ...createConsentTools(runtime),
      ...createSectionTools(runtime),
      ...createWaiting(runtime),
    },
  };
};
export type PageTools = ReturnType<typeof createPageTools>;
