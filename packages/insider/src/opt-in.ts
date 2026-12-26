import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, isFlag, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { inDays, MINUTE, nowSeconds, SECOND } from "./clock.js";
import { EVENTS } from "./events.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import { NAMES } from "./names.js";
import type { PushClicks } from "./push-clicks.js";
import type { Site } from "./site.js";
import { hasFields, randomText } from "./text.js";

/** The version of Insider's service worker that this tag knows. */
export const WORKER_VERSION = 32;
const workerFile = "insider-sw-sdk.js";
const proceed = "nativeOptIn:proceed:default";
const cancel = "nativeOptIn:proceed:cancel";

const isSupported = ({ device, rules }: Site) => {
  const { isDesktop, isMobile, isStandalone, name, version } = device;
  const oldest = new Map([
    ["Chrome", 50],
    ["Edg", 17],
    ["Edge", 17],
    ["Firefox", 50],
    ["Opera", isMobile ? 46 : 42],
    ["Safari", 16],
    ["Samsung Internet", 7],
    ["Yandex", 14],
  ]).get(name);
  return (
    "Notification" in window &&
    "PushManager" in window &&
    "permissions" in navigator &&
    Boolean(rules("getLang")) &&
    oldest !== undefined &&
    version >= oldest &&
    (name !== "Safari" || isDesktop || isStandalone)
  );
};
const smallBrowsers = new Set(["Firefox", "Opera", "Safari", "Yandex"]);
/** The browser names that Insider's push service uses. */
const browserName = ({ device: { isMobile, name } }: Site) => {
  if (isMobile && name === "Chrome") {
    return "Handheld Browser";
  }
  return isMobile && smallBrowsers.has(name)
    ? `${name} Handheld Browser`
    : name;
};
/** What the visitor decided before: true, false or null. */
export const pushDecision = ({ store }: Site): Value => {
  const { state } = fieldsOf(store.get(NAMES.pushPermission));
  return isFlag(state) ? state : null;
};

/** Read the subscription that Insider's service worker or this site stored. */
export const readPush = (site: Site, receive: (push: Fields) => void) => {
  const { store, worker } = site;
  worker.ask("getPushStorageData", (push) =>
    receive(
      hasFields(push)
        ? push
        : {
            insdrPayloadComplete: store.get("ins-wp-payload-complete"),
            insdrSubsId: store.get(NAMES.pushToken),
            insdrSubsIdCreateDate: store.get(NAMES.pushTokenDate),
            migratedSDK: store.get(NAMES.pushMigrated),
            nativePermissionImpression: store.get(
              "ins-wp-native-permission-impression"
            ),
            permissionState: pushDecision(site),
            pushRequestSent: store.get(NAMES.pushRequested),
          }
    )
  );
};

/** Keep Insider's record of the visitor's push subscription up to date. */
export const followPush = (
  site: Site,
  logs: Logs,
  clicks: Pick<PushClicks, "report">
) => {
  const { bus, device, hosts, network, rules, settings, signal, store } = site;
  const options = settings.webPush;
  const before = store.get(NAMES.pushPermission);
  const asked = new AbortController();
  const once = AbortSignal.any([signal, asked.signal]);

  const describe = (token: string): Fields => ({
    language: rules("getLang"),
    token,
    userId: site.visitor.id,
  });
  const save = (token: string, created = nowSeconds()) =>
    store.set(
      NAMES.pushStorage,
      { ...describe(token), createDate: created, updateDate: nowSeconds() },
      { allowNumbers: true, expires: inDays(365) }
    );
  const announce = (userId: string, token: string) => {
    network.postJson(
      `${hosts.carrier}v2/web-push/token-collector`,
      {
        browser: browserName(site),
        language: rules("getLang"),
        method: "updateUserID",
        partner: settings.partner.pName,
        token,
        userId,
      },
      { headers: { partner: settings.partner.pName } }
    );
    store.remove(NAMES.customAttributes);
  };
  const createdAt = () =>
    Number(fieldsOf(store.get(NAMES.pushStorage)).createDate) || nowSeconds();
  const compare = (token: string) => {
    const known = store.get(NAMES.pushStorage);
    if (!hasFields(known)) {
      save(token);
      return;
    }
    const current = describe(token);
    if (
      known.language !== current.language ||
      known.userId !== current.userId
    ) {
      save(token, createdAt());
      announce(String(site.visitor.id), token);
    }
  };
  /** Let the browser look for a newer service worker once per version. */
  const updateWorker = async () => {
    if (store.get(NAMES.pushWorker) === WORKER_VERSION) {
      return;
    }
    if (options.nativeOptInIsActive && "serviceWorker" in navigator) {
      const found = await navigator.serviceWorker.getRegistrations();
      if (signal.aborted) {
        return;
      }
      await Promise.allSettled(
        found
          .filter(({ active }) => active?.scriptURL.includes(workerFile))
          .map((registration) => registration.update())
      );
    }
    if (!signal.aborted) {
      store.set(NAMES.pushWorker, WORKER_VERSION, { expires: inDays(365) });
    }
  };
  const show = () =>
    readPush(site, (push) => {
      const token = push.insdrSubsId;
      if (isText(token) && token !== "") {
        void updateWorker();
        compare(token);
      }
    });

  const setActiveTab = () => {
    if (!document.hidden) {
      store.set(NAMES.activeTab, randomText(11));
    }
  };
  const waitForDecision = () => {
    const { campaigns = [], status } = options.optInTemplates;
    const isSafari = device.name === "Safari";
    const delay = () => {
      const isGranted = Notification.permission === "granted";
      if (isGranted) {
        bus.dispatch(proceed);
      } else {
        later(signal, options.optInDelay, () => bus.dispatch(proceed));
      }
    };
    if (!status && !isSafari) {
      delay();
      return;
    }
    for (const { id } of campaigns) {
      bus.on(signal, `${EVENTS.infoCampaignShown}:${String(id)}`, () =>
        bus.dispatch(cancel)
      );
    }
    if (!isSafari) {
      bus.on(signal, EVENTS.noCampaign, delay);
    }
  };

  let polling: AbortController | undefined;
  /** The subscription appears a moment after the visitor agrees. */
  const waitForToken = () => {
    polling?.abort();
    const controller = new AbortController();
    polling = controller;
    const until = AbortSignal.any([signal, controller.signal]);
    const timer = setInterval(
      () =>
        readPush(site, ({ insdrSubsId: token }) => {
          if (isText(token) && token !== "" && !until.aborted) {
            save(token);
            controller.abort();
          }
        }),
      2 * SECOND
    );
    until.addEventListener("abort", () => clearInterval(timer), {
      once: true,
    });
    later(until, MINUTE, () => controller.abort());
  };
  const setPermission = (state: Value) =>
    store.set(NAMES.pushPermission, { state }, { expires: inDays(365) });
  const watchPermission = async () => {
    try {
      const status = await navigator.permissions.query({
        name: "notifications",
      });
      const update = () => {
        if (status.state === "granted") {
          store.remove(NAMES.pushRequested);
          waitForToken();
          setPermission(true);
        } else if (status.state === "denied") {
          for (const name of [
            NAMES.pushToken,
            NAMES.pushMigrated,
            NAMES.pushTokenDate,
            NAMES.pushStorage,
          ]) {
            store.remove(name);
          }
          setPermission(false);
        } else {
          setPermission(null);
        }
      };
      status.addEventListener("change", update, { signal });
    } catch {
      // Some browsers cannot answer questions about notifications.
    }
  };
  const reportSilentDenial = () => {
    const isDenied = Notification.permission === "denied" && !hasFields(before);
    if (!isDenied || store.get(NAMES.silentDenied)) {
      return;
    }
    store.set(NAMES.silentDenied, true, { expires: inDays(365) });
    logs.send(LOG.pushSubscriber, {
      browser: device.name,
      isMobile: device.isMobile,
      isNativeOptIn: 1,
      language: rules("getLang"),
      logCount: 1,
      logType: "silent-permission-denied",
      type: "webPush",
    });
  };

  if (!settings.sendsPushes || !isSupported(site)) {
    return;
  }
  bus.on(once, proceed, show);
  bus.on(signal, cancel, () => asked.abort());
  bus.on<string>(signal, EVENTS.userIdUpdate, (id) =>
    readPush(site, ({ insdrSubsId: token }) => {
      if (isText(token) && token !== "") {
        save(token, createdAt());
        announce(id, token);
      }
    })
  );
  document.addEventListener("visibilitychange", setActiveTab, { signal });
  setActiveTab();
  if (options.nativeOptInIsActive) {
    void quietly(clicks.report());
  }
  waitForDecision();
  readPush(site, (push) => setPermission(push.permissionState));
  void watchPermission();
  reportSilentDenial();
};
