import { sha1Hex } from "@ownside/core/digests";
import { isFields, isText } from "@ownside/core/values";

import type { Config } from "./config.js";
import { isData } from "./config.js";
import { isPartner } from "./partner.js";
import type { Setting } from "./settings.js";

const usualContentHost = "cdn.pendo.io";
const projects =
  "pendo-au|pendo-eu|pendo-govramp|pendo-hsbc|pendo-io|pendo-jp-prod|pendo-tv|pendo-us1";
/** The servers of Pendo itself. */
const own = [
  /^https:\/\/(?:(?:adopt|oem)\.)?(?:us1\.)?(?:app|via|adopt|cdn|oem|novus-api|novus|portal)(?:\.(?:au|eu|gov|hsbc|jpn|tv))?\.pendo\.io$/u,
  new RegExp(
    `^https://(?:hotfix-(?:ops|app)-\\d+|\\d{8}t\\d{4})-dot-(?:${projects})\\.appspot\\.com$`,
    "u"
  ),
  new RegExp(
    `^https://(?:${projects})-static\\.storage\\.googleapis\\.com$`,
    "u"
  ),
];
const scheme = /^[a-z][a-z\d+.-]*:\/\//iu;
const withScheme = (host: string) =>
  host.includes("://") ? host : `https://${host}`;
/** The form that Pendo stores hashes in: SHA-1 as base64url without padding. */
export const hashOf = (text: string) => {
  const bytes = (sha1Hex(text).match(/../gu) ?? []).map((pair) =>
    String.fromCodePoint(Number.parseInt(pair, 16))
  );
  return btoa(bytes.join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/[=]+$/u, "");
};
/** The host and the domains above it, down to the last two labels. */
const domainsOf = (address: string) => {
  const host = (address.split(":")[0] ?? "").toLowerCase();
  if (!host || /^[\d.]+$/u.test(host)) {
    return [];
  }
  const labels = host.split(".");
  return labels
    .slice(0, -1)
    .map((_label, index) => labels.slice(index).join("."));
};
/** A pattern has to match the whole origin. Only its port can be left out. */
const patternOf = (rule: Setting | undefined) => {
  if (rule instanceof RegExp) {
    return new RegExp(
      `^(?:${rule.source})(?::\\d+)?$`,
      rule.ignoreCase ? "iu" : "u"
    );
  }
  if (isData(rule) && isFields(rule) && rule.regexp && isText(rule.value)) {
    const inner =
      /^\/(?<inner>.*)\/$/u.exec(rule.value)?.groups?.inner ?? rule.value;
    return new RegExp(`^(?:${inner})(?::\\d+)?$`, "u");
  }
};
const textIn = (rule: Setting | undefined) => {
  if (!isData(rule)) {
    return;
  }
  return isFields(rule) ? rule.value : rule;
};

/** Which origins the settings trust with messages and with the content of guides. */
export const createTrustedOrigins = (config: Config) => {
  const rules = () => {
    const found = config.setting("allowedOriginServers");
    const items: (Setting | undefined)[] = Array.isArray(found) ? found : [];
    return items;
  };
  const hashes = () => config.list("allowedOriginServerHashes");
  const matches = (text: string) =>
    (hashes().length > 0 && hashes().includes(hashOf(text))) ||
    rules().some(
      (rule) => patternOf(rule)?.test(text) ?? textIn(rule) === text
    );
  const hosts = () => {
    const content = withScheme(config.text("contentHost") ?? usualContentHost);
    const adopt = config.text("adoptHost");
    return [
      location.origin,
      withScheme(config.text("dataHost") ?? "app.pendo.io"),
      withScheme(config.text("assetHost") ?? content),
      content,
      ...(adopt ? [`https://${adopt}`] : []),
    ];
  };
  const trusts = (origin: string | undefined) => {
    if (!origin) {
      return false;
    }
    const host = origin.replace(scheme, "");
    return (
      hosts().includes(origin) ||
      matches(origin) ||
      matches(host) ||
      domainsOf(host).some(
        (domain) =>
          rules().includes(`.${domain}`) ||
          hashes().includes(hashOf(`.${domain}`))
      ) ||
      own.some((pattern) => pattern.test(origin))
    );
  };
  return {
    /** Whether an origin can give guides their content. Without a list, all can. */
    allowsContent: (origin: string) =>
      isPartner(config) ||
      (rules().length === 0 && hashes().length === 0) ||
      trusts(origin),
    trusts,
  };
};
export type TrustedOrigins = ReturnType<typeof createTrustedOrigins>;
