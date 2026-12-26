import { exposeGlobal } from "@ownside/core/client";

import type { Strategy } from "./entries.js";
import { errorOf } from "./logger.js";
import type { ErrorReport, Logger } from "./logger.js";
import { checkStorage } from "./settings.js";
import type { IsActive, PluginName } from "./settings.js";
import {
  copy,
  fieldsOf,
  hasFields,
  isFields,
  isPresent,
  merge,
  textOf,
} from "./values.js";
import type { Fields, Value } from "./values.js";

const context = "ConfigManager::";
const managers = {
  custom: "CustomConsentManager",
  iubenda: "IubendaConsentManager",
  ketch: "KetchConsentManager",
  oneTrust: "OneTrustConsentManager",
} as const satisfies Record<string, PluginName>;
export type Provider = keyof typeof managers;
const providerNames = "iubenda,oneTrust,ketch,custom";
const isProvider = (value: string | undefined): value is Provider =>
  value !== undefined && Object.hasOwn(managers, value);

interface ConsentIds extends Fields {
  allowedConsentIds: Value;
  deniedConsentIds: Value;
}
const isIdList = (value: Value) => Array.isArray(value) || hasFields(value);
const textsOf = (value: Value) =>
  Array.isArray(value) ? value.flatMap((item) => textOf(item) ?? []) : [];

/** Read the consent management options of the load or consent call. */
const parseManagement = (value: Value, logger: Logger) => {
  const options = fieldsOf(value);
  const enabled = options.enabled === true;
  const name = enabled ? textOf(options.provider) : undefined;
  if (name && !isProvider(name)) {
    logger.error(
      `${context} The consent manager "${name}" is not supported. Please choose one of the following supported consent managers: "${providerNames}".`
    );
  }
  const provider = isProvider(name) ? name : undefined;
  const { allowedConsentIds: allowed, deniedConsentIds: denied } = options;
  const ids: ConsentIds = {
    allowedConsentIds: enabled && isIdList(allowed) ? allowed : [],
    deniedConsentIds: enabled && isIdList(denied) ? denied : [],
  };
  return {
    enabled: enabled && provider !== undefined,
    ids,
    known: enabled && (isIdList(allowed) || isIdList(denied)),
    provider,
  };
};

interface ConsentPage extends Window {
  OneTrust?: {
    GetDomainData: () => { Groups: { CustomGroupId: string }[] };
  };
  OnetrustActiveGroups?: string;
  _iub?: { cs?: { consent?: { purposes?: Fields } } };
  getIubendaUserConsentedPurposes?: () => string[];
  getIubendaUserDeniedPurposes?: () => string[];
  getKetchUserConsentedPurposes?: () => string[];
  getKetchUserDeniedPurposes?: () => string[];
  ketchConsent?: Fields;
  updateIubendaConsent?: (purposes: Fields) => void;
  updateKetchConsent?: (purposes: Fields) => void;
}

const isInactive = () => false;
const split = (purposes: Fields | undefined): ConsentIds => {
  const names = Object.keys(purposes ?? {});
  return {
    allowedConsentIds: names.filter((name) => purposes?.[name]),
    deniedConsentIds: names.filter((name) => !purposes?.[name]),
  };
};
const ketchCookie = (text: string) => {
  const record: Value = JSON.parse(atob(text));
  return isFields(record)
    ? Object.fromEntries(
        Object.entries(record).map(([name, value]) => [
          name,
          fieldsOf(value).status === "granted",
        ])
      )
    : undefined;
};
const iubendaCookie = (text: string) => {
  const record: Value = JSON.parse(decodeURIComponent(text));
  const { purposes } = fieldsOf(record);
  return isFields(purposes) ? purposes : undefined;
};

type ReadCookie = (match: (name: string) => boolean) => string | undefined;
/** Settings of the wrong type are an error, not an empty list. */
const namesIn = (value: Value, key: string) => {
  if (!Array.isArray(value)) {
    throw new TypeError("The consent settings are not a list");
  }
  return value
    .map((item) => String(fieldsOf(item)[key]).trim())
    .filter(Boolean);
};
const isGranted = (
  granted: Value,
  names: string[],
  strategy: Value
): boolean => {
  const known = new Set(textsOf(granted));
  return strategy === "or"
    ? names.length === 0 || names.some((name) => known.has(name))
    : names.every((name) => known.has(name));
};

const parseCookie = (
  source: string,
  text: string | undefined,
  parse: (text: string) => Fields | undefined,
  logger: Logger
): Fields | undefined => {
  try {
    return text ? parse(text) : undefined;
  } catch (error) {
    logger.error(
      `${source}:: Failed to parse the consent cookie.`,
      errorOf(error)
    );
  }
};

export interface PreConsent {
  delivery: "buffer" | "immediate";
  enabled: boolean;
  strategy: Strategy | undefined;
}
interface PostConsent {
  discardPreConsentEvents: boolean;
  integrations: Fields | undefined;
  sendPageEvent: boolean;
  storage: Value;
  trackConsent: boolean;
}

const parseStrategy = (storage: Fields, logger: Logger) => {
  const { enabled, strategy } = storage;
  if (strategy !== undefined) {
    logger.warn(
      `${context} The pre-consent storage strategy option is deprecated. Please enable "storage" in the pre-consent options and use the "storage" load API option instead.`
    );
  }
  if (enabled === true) {
    return;
  }
  const strategies: Strategy[] = ["none", "session", "anonymousId"];
  const known = strategies.find((name) => name === (strategy ?? "none"));
  if (!known) {
    logger.warn(
      `${context} The pre-consent storage strategy "${String(strategy)}" is not supported. Please choose one of the following supported strategies: "none, session, anonymousId". The default strategy "none" will be used instead.`
    );
  }
  return known ?? "none";
};
const parseDelivery = (events: Fields, logger: Logger) => {
  const { delivery } = events;
  if (
    isPresent(delivery) &&
    delivery !== "immediate" &&
    delivery !== "buffer"
  ) {
    logger.warn(
      `${context} The pre-consent events delivery type "${String(delivery)}" is not supported. Please choose one of the following supported types: "immediate, buffer". The default type "immediate" will be used instead.`
    );
  }
  return delivery === "buffer" ? delivery : "immediate";
};

/** RudderStack's own consent features: what the visitor allows, and since when. */
export class Consents {
  readonly enabled: boolean;
  #ids: ConsentIds;
  #isActive: IsActive = isInactive;
  #isKnown: boolean;
  readonly #logger: Logger;
  post: PostConsent = {
    discardPreConsentEvents: false,
    integrations: undefined,
    sendPageEvent: false,
    storage: undefined,
    trackConsent: false,
  };
  readonly pre: PreConsent;
  readonly provider: Provider | undefined;
  #strategy: string | undefined = "and";

  constructor(options: Fields, logger: Logger) {
    this.#logger = logger;
    const { enabled, ids, known, provider } = parseManagement(
      options.consentManagement,
      logger
    );
    this.enabled = enabled;
    this.#ids = ids;
    this.#isKnown = known;
    this.provider = provider;
    const pre = fieldsOf(options.preConsent);
    const strategy = parseStrategy(fieldsOf(pre.storage), logger);
    this.pre = {
      delivery: parseDelivery(fieldsOf(pre.events), logger),
      enabled: pre.enabled === true && !known && enabled,
      strategy,
    };
  }

  get plugin() {
    return this.provider && managers[this.provider];
  }
  /** Details for the context of every event. */
  get details(): Fields {
    return {
      ...copy(this.#ids),
      provider: this.provider,
      resolutionStrategy: this.#strategy,
    };
  }

  start(
    isActive: IsActive,
    strategy: string | undefined,
    readCookie: ReadCookie,
    signal: AbortSignal
  ) {
    this.#isActive = isActive;
    this.#strategy = this.provider ? strategy : "and";
    if (!this.enabled || this.#isKnown) {
      return;
    }
    this.#expose(signal);
    if (!this.pre.enabled) {
      this.#ask(readCookie);
    }
  }

  /** The visitor decided. The page passes the details to the consent call. */
  decide(value: Value, readCookie: ReadCookie) {
    this.pre.enabled = false;
    const options = copy(fieldsOf(value));
    const { consentManagement, integrations, storage } = options;
    if (storage !== undefined) {
      checkStorage(storage, "ConsentAPI", this.#logger);
    }
    this.post = {
      discardPreConsentEvents: options.discardPreConsentEvents === true,
      integrations: hasFields(integrations) ? integrations : undefined,
      sendPageEvent: options.sendPageEvent === true,
      storage: storage === undefined ? this.post.storage : storage,
      trackConsent: options.trackConsent === true,
    };
    const { ids, known } = parseManagement(
      hasFields(consentManagement)
        ? merge(consentManagement, { enabled: this.enabled })
        : undefined,
      this.#logger
    );
    const last = { ids: this.#ids, isKnown: this.#isKnown };
    this.#ids = ids;
    this.#isKnown = known;
    if (this.enabled && !known) {
      this.#ask(readCookie);
    }
    if (last.isKnown && !this.#isKnown) {
      // A call about something else must not undo a refusal.
      this.#ids = last.ids;
      this.#isKnown = true;
    }
  }

  allows(config: Fields, report: ErrorReport) {
    if (!this.plugin || !this.#isActive(this.plugin) || !this.#isKnown) {
      return true;
    }
    try {
      return this.#check(config);
    } catch (error) {
      report(
        `${this.plugin}Plugin`,
        "Failed to determine the consent status for the destination. Please check the destination configuration and try again.",
        errorOf(error)
      );
      return true;
    }
  }
  #check(config: Fields) {
    const { provider } = this;
    const granted = this.#ids.allowedConsentIds;
    const {
      consentManagement: rules,
      ketchConsentPurposes: purposes,
      oneTrustCookieCategories: categories,
    } = config;
    if (rules) {
      const rule = (Array.isArray(rules) ? rules : [])
        .map((item) => fieldsOf(item))
        .find((item) => item.provider === provider);
      const own =
        provider === "custom" || provider === "iubenda"
          ? rule?.resolutionStrategy
          : undefined;
      return (
        !rule?.consents ||
        isGranted(
          granted,
          namesIn(rule.consents, "consent"),
          own ?? this.#strategy
        )
      );
    }
    if (provider === "oneTrust" && categories) {
      return isGranted(
        granted,
        namesIn(categories, "oneTrustCookieCategory"),
        "and"
      );
    }
    return (
      provider !== "ketch" ||
      !purposes ||
      isGranted(granted, namesIn(purposes, "purpose"), "or")
    );
  }

  #apply(purposes: Fields | undefined) {
    this.#ids = split(purposes);
    this.#isKnown = purposes !== undefined;
  }
  /** Read the decision from the consent manager on the page. */
  #ask(readCookie: ReadCookie) {
    if (!this.plugin || !this.#isActive(this.plugin)) {
      return;
    }
    const page: ConsentPage = window;
    const logger = this.#logger;
    if (this.provider === "oneTrust") {
      this.#askOneTrust(page);
    } else if (this.provider === "ketch") {
      this.#apply(
        page.ketchConsent ??
          parseCookie(
            "KetchConsentManagerPlugin",
            readCookie((name) => name === "_ketch_consent_v1_"),
            ketchCookie,
            logger
          )
      );
    } else if (this.provider === "iubenda") {
      const consent = page._iub?.cs?.consent;
      if (!consent) {
        logger.error(
          "PluginsManager:: The iubenda script has to load before RudderStack."
        );
      }
      this.#apply(
        consent && (consent.purposes ?? this.#askIubenda(readCookie))
      );
    }
  }
  #askIubenda(readCookie: ReadCookie) {
    const source = "IubendaConsentManagerPlugin";
    const text = readCookie((name) => /^_iub_cs-\d+$/u.test(name));
    if (text === undefined) {
      this.#logger.error(
        `${source}:: Failed to read the consent cookie.`,
        new Error("Iubenda Cookie not found with the specified pattern.")
      );
    }
    return parseCookie(source, text, iubendaCookie, this.#logger);
  }
  #askOneTrust({ OneTrust, OnetrustActiveGroups }: ConsentPage) {
    if (!OneTrust || !OnetrustActiveGroups) {
      this.#logger.error(
        "OneTrustConsentManagerPlugin:: Failed to access OneTrust SDK resources. Please ensure that the OneTrust SDK is loaded successfully before RudderStack SDK."
      );
      this.#isKnown = false;
      return;
    }
    const active = OnetrustActiveGroups.split(",").filter(Boolean);
    this.#ids = {
      allowedConsentIds: active,
      deniedConsentIds: OneTrust.GetDomainData()
        .Groups.map(({ CustomGroupId }) => CustomGroupId)
        .filter((id) => !active.includes(id)),
    };
    this.#isKnown = true;
  }

  /** Functions that these consent managers call on the page. */
  #expose(signal: AbortSignal) {
    if (!this.plugin || !this.#isActive(this.plugin)) {
      return;
    }
    const page: ConsentPage = window;
    const allowed = () => textsOf(this.#ids.allowedConsentIds);
    const denied = () => textsOf(this.#ids.deniedConsentIds);
    const update = (purposes: Fields) => this.#apply(purposes);
    const add = <Name extends keyof ConsentPage>(
      name: Name,
      value: ConsentPage[Name]
    ) =>
      signal.addEventListener("abort", exposeGlobal(page, name, value), {
        once: true,
      });
    if (this.provider === "ketch") {
      add("getKetchUserConsentedPurposes", allowed);
      add("getKetchUserDeniedPurposes", denied);
      add("updateKetchConsent", update);
    } else if (this.provider === "iubenda") {
      add("getIubendaUserConsentedPurposes", allowed);
      add("getIubendaUserDeniedPurposes", denied);
      add("updateIubendaConsent", update);
    }
  }
}
