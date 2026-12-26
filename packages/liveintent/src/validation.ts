import { isCallable } from "@ownside/core/callable";
import { isFields, isNumber, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { HubCommand, LiveIntentConfig } from "./types.js";

/** Page code is untyped, so every value is checked before a command runs. */
type Check = <Item>(value: Item) => boolean;

const tagged =
  (name: string): Check =>
  (value) =>
    Object.prototype.toString.call(value) === `[object ${name}]`;
const text = tagged("String");
const flag = tagged("Boolean");
const number: Check = (value) =>
  tagged("Number")(value) && !Number.isNaN(value);
const callable: Check = (value) => isCallable(value);
/** Lists, records and functions, but not plain values. */
export const isContainer: Check = (value) =>
  ![
    "BigInt",
    "Boolean",
    "Null",
    "Number",
    "String",
    "Symbol",
    "Undefined",
  ].some((name) => tagged(name)(value));
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const list =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every((item) => check(item));
const record =
  (check: Check): Check =>
  (value) =>
    isContainer(value) &&
    Object.values(value ?? {}).every((item) => check(item));
const having =
  (members: Record<string, Check>): Check =>
  (value) => {
    const given = new Map(Object.entries(value ?? {}));
    return (
      isContainer(value) &&
      Object.entries(members).every(([name, check]) => check(given.get(name)))
    );
  };
const oneOf =
  (...values: (boolean | string)[]): Check =>
  (value) =>
    values.some((item) => Object.is(item, value));
const either =
  (...checks: Check[]): Check =>
  (value) =>
    checks.some((check) => check(value));

const texts = optional(list(text));
const extraction = having({
  emailCssSelectors: texts,
  queryParameterRegexes: texts,
  windowPropertyPaths: texts,
});
const triggers = having({
  onId5Change: optional(having({ enabled: optional(flag) })),
  pageEvents: optional(
    list(having({ eventSourceCssSelector: text, eventType: text }))
  ),
});
const notice = having({ consentString: text });
const consent = having({
  forcedPrivacyMode: optional(flag),
  gdpr: optional(having({ consentString: text, gdprApplies: optional(flag) })),
  gpp: optional(
    having({ applicableSections: list(number), consentString: text })
  ),
  usPrivacy: optional(notice),
});
const integration = either(
  having({
    appId: optional(text),
    publisherId: optional(text),
    type: oneOf("application"),
  }),
  having({ distributorId: text, type: oneOf("distributor") }),
  having({
    distributorId: optional(text),
    publisherId: optional(text),
    type: oneOf("custom"),
  })
);
const proxyAddress: Check = (value) => {
  const address = String(value).trim();
  return (
    text(value) &&
    !/[?#]/u.test(address) &&
    URL.canParse(address) &&
    /^https?:$/u.test(new URL(address).protocol)
  );
};
const setup = either(
  having({ baseUrl: proxyAddress, type: oneOf("first_party") }),
  having({ type: oneOf("third_party") })
);
const parameter = either(text, number, flag);
const parameters = optional(record(either(parameter, list(parameter))));
const switched = (members: Record<string, Check>) =>
  optional(
    either(
      having({ enabled: optional(oneOf(false)) }),
      having({ ...members, enabled: oneOf(true) })
    )
  );
const clientRef: Check = (value) => value === null || tagged("Object")(value);
const register = having({
  autoCollectSettings: optional(
    having({ delay: optional(number), enabled: optional(flag) })
  ),
  clientDetails: having({
    collaborator: optional(text),
    name: text,
    version: text,
  }),
  clientRef,
  collectSettings: optional(
    having({ retries: optional(number), timeout: optional(number) })
  ),
  consent: optional(consent),
  emailExtractionSettings: optional(extraction),
  eventTriggeredCollectionSettings: optional(triggers),
  id5CollectionSettings: switched({ pollingInterval: optional(number) }),
  idCookieSettings: optional(
    either(
      having({ type: optional(oneOf("generated")) }),
      having({
        key: text,
        source: oneOf("cookie", "local_storage"),
        type: oneOf("provided"),
      })
    )
  ),
  integration,
  liveConnectSetup: optional(setup),
  pageDependentSettings: optional(
    record(
      record(
        having({
          emailExtractionSettings: optional(extraction),
          eventTriggeredCollectionSettings: optional(triggers),
        })
      )
    )
  ),
  partnerCookies: optional(
    (value) => value instanceof Set && list(text)([...value])
  ),
  pixelSyncSettings: switched({
    euns: optional(flag),
    pixelTimeout: optional(number),
  }),
  resolveSettings: optional(
    having({ identityPartner: optional(text), timeout: optional(number) })
  ),
  urlCollectionSettings: optional(
    having({
      mode: optional(oneOf("full", "no_path")),
      queryParametersFilter: optional(text),
    })
  ),
});
const action = either(
  having({ targetKey: text, type: oneOf("write_to_local_storage") }),
  having({
    domain: optional(text),
    sameSite: optional(oneOf("lax", "none", "strict")),
    targetKey: text,
    type: oneOf("write_to_cookie"),
  }),
  having({ callback: callable, type: oneOf("callback") })
);
const checks: Record<HubCommand["type"], Check> = {
  collect: having({
    clientRef,
    sourceEvent: isContainer,
  }),
  debug: having({ onEvents: optional(callable), onHub: optional(callable) }),
  log: either(
    having({ level: oneOf("debug", "info", "warn"), message: text }),
    having({
      cause: optional(tagged("Error")),
      level: oneOf("error"),
      message: text,
      name: text,
    })
  ),
  nonid: having({
    additionalResolveParameters: parameters,
    clientRef,
    onFailure: optional(callable),
    onSuccess: callable,
  }),
  register_client: register,
  resolve: having({
    additionalResolveParameters: parameters,
    clientRef,
    onFailure: optional(callable),
    onSuccess: list(action),
    requestedAttributes: texts,
  }),
};

/** Whether a command, which may come from untyped page code, can run. */
export const isCommand = (command: HubCommand | null | undefined) =>
  isPresent(command) &&
  Object.hasOwn(checks, command.type) &&
  checks[command.type](command);

const settings = having({
  ajaxRetries: optional(number),
  ajaxTimeout: optional(number),
  appId: optional(text),
  collaborator: optional(text),
  defaultEventDelay: optional(number),
  euns: optional(flag),
  forcedPrivacyMode: optional(flag),
  gdprApplies: optional(flag),
  gdprConsent: optional(text),
  gppApplicableSections: optional(list(number)),
  gppString: optional(text),
  identifiersToResolve: optional(either(text, list(text))),
  identityResolutionConfig: optional(
    having({
      ajaxTimeout: optional(number),
      idCookieMode: optional(oneOf("generated", "provided")),
      publisherId: optional(either(text, number)),
      requestedAttributes: texts,
      source: optional(text),
    })
  ),
  pixelTimeout: optional(number),
  plainNonId: optional(flag),
  queryParametersFilter: optional(text),
  scrapingCookieNames: optional(either(text, list(text))),
  sync: optional(flag),
  urlCollectionMode: optional(oneOf("full", "no_path")),
  usPrivacyString: optional(text),
  wrapperName: optional(text),
});
/** Other settings are checked when the client registers. */
export const isConfig = (config: LiveIntentConfig) => settings(config);

const plain = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map((item) => plain(item));
  }
  if (value instanceof Date) {
    return {};
  }
  if (isFields(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, plain(item)])
    );
  }
  if (either(text, flag)(value) || value === null) {
    return value;
  }
  if (value === undefined || (isNumber(value) && !Number.isNaN(value))) {
    return value;
  }
  throw new TypeError("An event can hold only JSON values");
};
/** Copy an event. Functions, symbols and NaN make it invalid. */
export const plainEvent = (event: Fields) => {
  try {
    const copy = plain(event);
    return isFields(copy) ? copy : undefined;
  } catch {
    // The caller reports an invalid event.
  }
};
