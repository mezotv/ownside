import { exposeGlobal, installOnce } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import type { BannerChoice } from "./banner.js";
import { ClassicTracker } from "./classic.js";
import type { ClassicSettings, TrackerValues } from "./classic.js";
import { ConsentApi } from "./consent-api.js";
import { readParameter, storeCookie } from "./page.js";
import { defaultDomain } from "./tracker.js";
import type {
  Host as TrackerHost,
  Tracker,
  TrackerField,
  TrackerHooks,
} from "./tracker.js";

export type { BannerChoice } from "./banner.js";
export type { TrackerValues } from "./classic.js";
export type { BannerRequest, TrackerField, TrackerHooks } from "./tracker.js";

const readAccount = (value: string | number, label: string) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError(`Expected a positive Pardot ${label} ID`);
  }
  return id;
};

export interface PardotOptions extends TrackerHooks {
  /** Account ID from the tracking snippet. */
  piAId: string | number;
  /** Campaign ID from the tracking snippet. */
  piCId: string | number;
  /** Your tracking domain, such as go.example.com. Defaults to pi.pardot.com. */
  piDomain?: string;
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
}
export interface PageView {
  referrer?: string;
  title?: string;
  url?: string;
}

/** Track visits through the Account Engagement consent API. */
export const createPardotTracking = (options: PardotOptions) => {
  const accountId = readAccount(options.piAId, "account");
  const campaignId = readAccount(options.piCId, "campaign");
  const api = new ConsentApi(options);
  api.create({
    accountId,
    campaignId,
    domain: options.piDomain || defaultDomain,
    identity: () => ({ account: accountId, campaign: campaignId }),
  });
  if (options.consent !== false) {
    api.consent(true);
  }
  return {
    /** Delete the cookies here and ask Pardot to clear its own. */
    clearTrackingCookies: () => api.tracker?.clearTrackingCookies(),
    consent: (granted: boolean) => api.consent(granted),
    dispose: () => api.dispose(),
    flush: () => api.flush(),
    hideConsentBanner: (choice: BannerChoice = null) =>
      api.hideConsentBanner(choice),
    /** Send a page view with the current address and title. */
    pageView(view: PageView = {}) {
      const { tracker } = api;
      tracker?.set("url", view.url ?? location.href);
      tracker?.set("title", view.title ?? document.title);
      if (view.referrer !== undefined) {
        tracker?.set("referrer", view.referrer);
      }
      tracker?.sendPageView();
    },
    /** Record an opt-out, delete the cookies and tell Pardot. */
    revokeConsent: () => api.tracker?.revokeConsent(),
    set: (name: TrackerField, value: string | number | null) =>
      api.set(name, value),
    /** Store the visitor's choice for Pardot. Page views need a choice other than false. */
    setOptIn: (choice: boolean) => api.setOptIn(choice),
    showConsentBanner: () => api.tracker?.showConsentBanner(),
    visitorId: () => api.tracker?.getVisitorId() ?? undefined,
  };
};

export interface ClassicOptions {
  piAId: string | number;
  piCId?: string | number;
  /** Your tracking domain. Defaults to pi.pardot.com. */
  piHostname?: string;
  piIncludeInActivities?: string | number | boolean;
  piPoints?: string | number;
  piProfileId?: string | number;
  consent?: boolean;
}

/** Track visits like the classic pd.js snippet. Links with the pardotTrackClick class are reported. */
export const createPardotClassicTracking = (options: ClassicOptions) => {
  const accountId = readAccount(options.piAId, "account");
  const values: TrackerValues = {};
  const settings: ClassicSettings = {
    accountId,
    campaignId: options.piCId,
    hostname: options.piHostname,
    includeInActivities: options.piIncludeInActivities,
    points: options.piPoints,
    profileId: options.piProfileId,
  };
  const tracker = new ClassicTracker(
    () => settings,
    () => values,
    () => tracker.pageView()
  );
  if (options.consent !== false) {
    tracker.consent(true);
  }
  return {
    consent: (granted: boolean) => tracker.consent(granted),
    dispose: () => tracker.gate.dispose(),
    flush: () => tracker.flush(),
    pageView: (url?: string) => tracker.pageView(url),
  };
};

export type PdtCommand =
  | [name: "clearTrackingCookies"]
  | [name: "create", accountId: number, campaignId: number, domain: string]
  | [name: "getTracker"]
  | [name: "hideConsentBanner", choice: BannerChoice]
  | [name: "revokeConsent"]
  | [name: "sendPageView"]
  | [name: "set", name: string, value: string | number | null]
  | [name: "setOptIn", choice: boolean]
  | [name: "showConsentBanner"]
  | [callback: TrackerCallback];
interface PdtStub {
  cq?: Iterable<PdtCommand[number]>[];
}
type Pdt = (...command: PdtCommand) => void;

interface Globals extends TrackerHost {
  pdt?: (Pdt & PdtStub) | PdtStub;
  pi?: { tracker?: TrackerValues };
  piGetCookie?: (name: string) => string;
  piGetParameter?: (address: string, name: string) => string | null;
  piIncludeInActivities?: string | number | boolean;
  piProfileId?: string | number;
  piSetCookie?: (name: string, value: string, days?: number) => void;
  piTracker?: (url?: string) => void;
  piVersion?: string;
}

type TrackerCallback = (tracker: Tracker | undefined) => void;
const isCallback = (value: PdtCommand[0]): value is TrackerCallback =>
  String(value) !== value;

type Argument = string | number | boolean | null | undefined;
interface Command {
  /** Pardot ignores a command with another number of arguments. */
  count: number;
  run: (values: Argument[]) => void;
}
const isNumber = (value: Argument): value is number => Number(value) === value;
const isText = (value: Argument): value is string => String(value) === value;
const isChoice = (value: Argument): value is boolean =>
  value === true || value === false;

const consentCommands = (host: Globals, api: ConsentApi) =>
  new Map<string, Command>([
    [
      "clearTrackingCookies",
      { count: 0, run: () => api.tracker?.clearTrackingCookies() },
    ],
    [
      "create",
      {
        count: 3,
        run([accountId, campaignId, domain]) {
          if (isNumber(accountId) && isNumber(campaignId) && isText(domain)) {
            api.create({
              accountId,
              campaignId,
              domain: domain || defaultDomain,
              identity: () =>
                host.piAId === undefined || host.piCId === undefined
                  ? undefined
                  : { account: host.piAId, campaign: host.piCId },
            });
          }
        },
      },
    ],
    [
      "hideConsentBanner",
      {
        count: 1,
        run: ([choice]) =>
          api.hideConsentBanner(isChoice(choice) ? choice : null),
      },
    ],
    ["revokeConsent", { count: 0, run: () => api.tracker?.revokeConsent() }],
    ["sendPageView", { count: 0, run: () => api.tracker?.sendPageView() }],
    [
      "set",
      {
        count: 2,
        run([name, value]) {
          if (isText(name)) {
            api.set(name, value);
          }
        },
      },
    ],
    [
      "setOptIn",
      {
        count: 1,
        run([choice]) {
          if (isChoice(choice)) {
            api.setOptIn(choice);
          }
        },
      },
    ],
    [
      "showConsentBanner",
      { count: 0, run: () => api.tracker?.showConsentBanner() },
    ],
  ]);

const installConsentApi = (host: Globals, options: InstallOptions) => {
  const api = new ConsentApi(options);
  const queue = host.pdt?.cq ?? [];
  if (options.consent !== false) {
    api.consent(true);
  }
  const commands = consentCommands(host, api);
  const pdt: Pdt = (...command) => {
    const [name, ...values] = command;
    if (isCallback(name)) {
      if (values.length === 0) {
        name(api.tracker);
      }
      return;
    }
    const handler = commands.get(name);
    if (handler?.count === values.length) {
      handler.run(values);
    }
  };
  const restore = exposeGlobal(host, "pdt", pdt);
  for (const entry of queue.splice(0)) {
    // SAFETY: pdt checks the name, count and types of every command.
    pdt(...([...entry] as PdtCommand));
  }
  return {
    consent: (granted: boolean) => api.consent(granted),
    dispose() {
      api.dispose();
      restore();
    },
    flush: () => api.flush(),
    pageView: () => pdt("sendPageView"),
  };
};

const installClassic = (host: Globals, options: InstallOptions) => {
  const namespace = host.pi ?? {};
  const values = namespace.tracker ?? {};
  const tracker = new ClassicTracker(
    () => ({
      accountId: host.piAId ?? "",
      campaignId: host.piCId,
      hostname: host.piHostname,
      includeInActivities: host.piIncludeInActivities,
      points: host.piPoints,
      profileId: host.piProfileId,
    }),
    () => values,
    () => tracker.pageView()
  );
  const restore = [
    exposeGlobal(host, "pi", Object.assign(namespace, { tracker: values })),
    exposeGlobal(host, "piGetCookie", (name) => readCookie(name) ?? ""),
    exposeGlobal(host, "piGetParameter", (address, name) =>
      readParameter(name, address)
    ),
    exposeGlobal(host, "piSetCookie", storeCookie),
    exposeGlobal(host, "piTracker", (url) => tracker.pageView(url)),
    exposeGlobal(host, "piVersion", "1.0.2"),
  ];
  if (options.consent !== false) {
    tracker.consent(true);
  }
  return {
    consent: (granted: boolean) => tracker.consent(granted),
    dispose() {
      tracker.gate.dispose();
      for (const undo of restore) {
        undo();
      }
    },
    flush: () => tracker.flush(),
    pageView: (url?: string) => tracker.pageView(url),
  };
};

export interface InstallOptions extends TrackerHooks {
  /** Use classic for pages with the pd.js snippet. Defaults to consent. */
  mode?: "classic" | "consent";
  /** Defaults to true. Commands other than create and set are dropped while denied. */
  consent?: boolean;
}

export type PardotInstallation = ReturnType<
  typeof installClassic | typeof installConsentApi
>;
const installations = createRegistry<Globals, PardotInstallation>();

/** Replace the pdt queue, or the classic pd.js globals. */
export const installPardotTracking = (options: InstallOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, (): PardotInstallation => {
    const classic = options.mode === "classic";
    const loaded = classic ? host.piTracker : host.pdt && !host.pdt.cq;
    if (loaded) {
      throw new Error("Pardot tracking is already installed");
    }
    return classic
      ? installClassic(host, options)
      : installConsentApi(host, options);
  });
};
