import { present } from "./checks.js";
import type { TargetGlobalSettings, TargetSettings } from "./types.js";

export const targetVersion = "2.10.2";
type Optional =
  | "allowHighEntropyClientHints"
  | "cookieDomain"
  | "crossDomain"
  | "cspScriptNonce"
  | "cspStyleNonce"
  | "globalMboxName"
  | "globalMboxParams"
  | "mboxParams"
  | "serverState";
/** Settings with every default filled in. */
export type Config = Required<Omit<TargetSettings, Optional>> &
  Pick<TargetSettings, Optional>;

const defaults = {
  analyticsLogging: "server_side",
  bodyHiddenStyle: "body {opacity: 0}",
  bodyHidingEnabled: true,
  clientCode: "",
  defaultContentHiddenStyle: "visibility: hidden;",
  deviceIdLifetime: 63_244_800_000,
  enabled: true,
  endpoint: "/rest/v1/delivery",
  imsOrgId: "",
  optinEnabled: false,
  optoutEnabled: false,
  overrideMboxEdgeServer: false,
  overrideMboxEdgeServerTimeout: 1_860_000,
  pageLoadEnabled: true,
  secureOnly: false,
  selectorsPollingTimeout: 5000,
  serverDomain: "",
  sessionIdLifetime: 1_860_000,
  supplementalDataIdParamTimeout: 30,
  telemetryEnabled: true,
  timeout: 3000,
  viewsEnabled: true,
  visitorApiTimeout: 2000,
};

const address = /^(?:\d{1,3}\.){3}\d{1,3}$/u;
const secondLevel = /^(?:biz|co|com|edu|gov|info|mil|name|net|nom|org)$/iu;
/** Keep three labels for names such as shop.co.uk, else two. */
export const cookieDomainOf = (hostname: string) => {
  if (address.test(hostname)) {
    return hostname;
  }
  const labels = hostname.split(".");
  const wide = labels.length > 2 && secondLevel.test(labels.at(-2) ?? "");
  return labels.slice(wide ? -3 : -2).join(".");
};

/** Leave out members without a value, so that they cannot hide a default. */
const given = (settings: TargetSettings): TargetSettings =>
  Object.fromEntries(
    Object.entries(settings).filter(([, value]) => present(value))
  );

/** The page's global settings win over the settings of the library. */
export const resolveSettings = (
  settings: TargetSettings,
  { globalMboxAutoCreate, ...overrides }: TargetGlobalSettings = {}
): Config => {
  const cookieDomain =
    location.protocol === "file:" ? "" : cookieDomainOf(location.hostname);
  const base = { ...defaults, cookieDomain, ...given(settings) };
  // Target does not support documents in quirks mode.
  if (document.compatMode !== "CSS1Compat") {
    return { ...base, enabled: false };
  }
  return {
    ...base,
    ...given({ pageLoadEnabled: globalMboxAutoCreate }),
    ...given(overrides),
  };
};
