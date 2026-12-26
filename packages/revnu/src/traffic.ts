import { cleanClickId, cleanLabel } from "./privacy.js";

export type TrafficClass =
  | "ai_referral"
  | "direct"
  | "organic_search"
  | "paid"
  | "referral";
export interface Traffic {
  referralSource?: string | undefined;
  trafficClass: TrafficClass;
}

const clickIds = [
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "rv_fbclid",
  "li_fat_id",
  "li_fatid",
  "msclkid",
  "ttclid",
  "twclid",
  "rdt_cid",
];
const paidMedium =
  /^(?:cp[cmv]|ppc|paid(?:[-_]?(?:social|search))?|display|re(?:targeting|marketing))$/u;

const assistants = new Map([
  ["anthropic", "claude"],
  ["bard", "gemini"],
  ["chatgpt", "chatgpt"],
  ["claude", "claude"],
  ["copilot", "copilot"],
  ["gemini", "gemini"],
  ["grok", "grok"],
  ["openai", "chatgpt"],
  ["perplexity", "perplexity"],
]);
const assistantHosts = {
  "bard.google.com": "gemini",
  "chat.openai.com": "chatgpt",
  "chatgpt.com": "chatgpt",
  "claude.ai": "claude",
  "copilot.microsoft.com": "copilot",
  "gemini.google.com": "gemini",
  "grok.com": "grok",
  "perplexity.ai": "perplexity",
};
const searchEngines = new Set([
  "bing",
  "brave",
  "duckduckgo",
  "google",
  "yahoo",
]);
const searchHosts = {
  "bing.com": "bing",
  "duckduckgo.com": "duckduckgo",
  "google.com": "google",
  "search.brave.com": "brave",
  "search.yahoo.com": "yahoo",
};
const nationalGoogle = /^google\.[a-z]{2,3}(?:\.[a-z]{2})?$/u;

const lookUp = (hosts: Record<string, string>, host: string) =>
  Object.entries(hosts).find(
    ([domain]) => host === domain || host.endsWith(`.${domain}`)
  )?.[1];
const bareHost = (host: string) => host.replace(/^www\./u, "");

const fromReferrer = (): Traffic => {
  let referrer: URL;
  try {
    referrer = new URL(document.referrer);
  } catch {
    return { trafficClass: "direct" };
  }
  if (referrer.origin === location.origin) {
    return { trafficClass: "direct" };
  }
  const host = bareHost(referrer.hostname);
  const assistant = lookUp(assistantHosts, host);
  if (assistant) {
    return { referralSource: assistant, trafficClass: "ai_referral" };
  }
  const engine = nationalGoogle.test(host)
    ? "google"
    : lookUp(searchHosts, host);
  return engine
    ? { referralSource: engine, trafficClass: "organic_search" }
    : { referralSource: host.slice(0, 128), trafficClass: "referral" };
};

/** Decide what brought the visitor here. Campaign parameters outrank the referrer. */
export const classifyTraffic = (params: URLSearchParams): Traffic => {
  const source = cleanLabel(params.get("utm_source"))?.toLowerCase() ?? "";
  const medium = cleanLabel(params.get("utm_medium"))?.toLowerCase() ?? "";
  if (
    paidMedium.test(medium) ||
    clickIds.some((name) => cleanClickId(params.get(name)))
  ) {
    return { referralSource: source || undefined, trafficClass: "paid" };
  }
  const assistant =
    assistants.get(source) ?? lookUp(assistantHosts, bareHost(source));
  if (assistant) {
    return { referralSource: assistant, trafficClass: "ai_referral" };
  }
  return medium === "organic" && searchEngines.has(source)
    ? { referralSource: source, trafficClass: "organic_search" }
    : fromReferrer();
};
