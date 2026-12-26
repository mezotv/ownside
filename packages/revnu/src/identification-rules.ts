import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** Second-level labels that belong to a public suffix, such as "co" in co.uk. */
const suffixLabels = new Set(["ac", "co", "com", "edu", "gov", "net", "org"]);
const withoutWww = (host: string) => host.toLowerCase().replace(/^www\./u, "");

export interface HostNames {
  base: string;
  host: string;
}
export const hostNames = (hostname: string): HostNames => {
  const host = withoutWww(hostname);
  const labels = host.split(".");
  const count = suffixLabels.has(labels.at(-2) ?? "") ? 3 : 2;
  return { base: labels.slice(-count).join("."), host };
};

/** Whether a list from the account names this host or its registered domain. */
export const listsHost = (list: Fields[string], names: HostNames) =>
  listOf(list).some((entry) => {
    const name = isText(entry) ? withoutWww(entry) : "";
    return name !== "" && (name === names.host || name === names.base);
  });

/** Letter's sites register themselves before they run. This package only runs known ones. */
const registeringCustomer = "1091";

const allowsHost = (config: Fields, customerId: string, names: HostNames) => {
  const { domainStates } = config;
  if (!names.host || !isFields(domainStates)) {
    return false;
  }
  const isListed = Object.hasOwn(domainStates, names.host);
  if (
    !isListed &&
    customerId === registeringCustomer &&
    config.autoRegisterDomains === true
  ) {
    return false;
  }
  if (domainStates[isListed ? names.host : names.base] !== true) {
    return false;
  }
  return (
    !Object.hasOwn(config, "activeDomains") ||
    listsHost(config.activeDomains, names)
  );
};

export const authorizes = (
  config: Fields,
  customerId: string,
  names: HostNames
) =>
  config.trackingEnabled === true &&
  String(config.customerId) === customerId &&
  allowsHost(config, customerId, names);

const escaped = (text: string) =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
const expressionOf = (rule: string) => {
  if (rule.startsWith("~")) {
    return rule.slice(1);
  }
  if (rule.startsWith("re:")) {
    return rule.slice(3);
  }
  return rule.includes("*")
    ? `^${rule.split("*").map(escaped).join(".*")}$`
    : `^${escaped(rule)}(/|$)`;
};
const passes = (rule: string, path: string) => {
  try {
    // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
    return new RegExp(expressionOf(rule), "i").test(path);
  } catch {
    // A broken rule must not disable the others.
    return false;
  }
};

const longestPath = 512;
const pathOf = (address: string) => {
  const { pathname } = URL.canParse(address, location.href)
    ? new URL(address, location.href)
    : location;
  return (pathname.replace(/\/+$/u, "") || "/")
    .toLowerCase()
    .slice(0, longestPath);
};

/** Accounts can limit identification to some paths of a site. No rules allow every path. */
export const allowsPath = (
  config: Fields,
  names: HostNames,
  address: string
) => {
  const rules = fieldsOf(config.pathRules);
  const own = listOf(rules[names.host]);
  const list = own.length > 0 ? own : listOf(rules[names.base]);
  const path = pathOf(address);
  return (
    list.length === 0 ||
    list.some((rule) => isText(rule) && rule !== "" && passes(rule, path))
  );
};
