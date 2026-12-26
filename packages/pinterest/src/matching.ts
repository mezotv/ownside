import { readContact } from "@ownside/core/automation";
import { hashUnlessDigest } from "@ownside/core/crypto";

import type { Fields, Value } from "./types.js";

const address = /[^\s@]+@[^\s@]+\.[a-z]{2,}/iu;
const identifiers = new Set([
  "em",
  "fn",
  "ln",
  "ph",
  "ge",
  "db",
  "ct",
  "st",
  "zp",
  "country",
  "external_id",
]);
const controls = new Set([
  "md_frequency",
  "chrome_new_user_agent_enabled",
  "ct_epik_iframe_enabled",
]);
const hash = async (raw: string) => {
  const normalized = raw.trim().toLowerCase();
  return normalized ? await hashUnlessDigest(normalized) : "";
};
const list = (value: Value): string[] =>
  Array.isArray(value) ? value.map(String) : [String(value)];

const field = (key: string, value: Value) => {
  const id = key.replace(/^aem_/u, "");
  if (
    value === null ||
    value === undefined ||
    !(
      key === "aem" ||
      identifiers.has(id) ||
      (String(value).includes("@") && address.test(String(value)))
    )
  ) {
    return value;
  }
  if (key === "external_id" && !Array.isArray(value)) {
    const parts = String(value)
      .replaceAll(/^\[|\]$/gu, "")
      .split(",")
      .map((item) => item.trim().replaceAll(/^["']|["']$/gu, ""))
      .filter(Boolean);
    return Promise.all(parts.map(hash));
  }
  if (Array.isArray(value)) {
    return Promise.all(list(value).map(hash));
  }
  return hash(String(value));
};

export const protect = async (data: Fields, partner: boolean) => {
  const entries = Object.entries(data).filter(
    ([key]) => !partner || !(controls.has(key) || key.startsWith("debug_aem_"))
  );
  const pairs = await Promise.all(
    entries.map(async ([key, value]) => [key, await field(key, value)] as const)
  );
  const result: Fields = Object.fromEntries(pairs);
  return result;
};

export const mergePartner = (prior: Fields, added: Fields) => {
  const next = { ...prior, ...added };
  for (const key of ["external_id", "aem_external_id"]) {
    if (prior[key] && added[key]) {
      next[key] = [...new Set([...list(added[key]), ...list(prior[key])])];
    }
  }
  return next;
};

// AEM uses separate keys from advertiser-supplied identifiers. Keep these
// per request so changing the form never reuses a previous visitor's details.
export const automaticMatch = async (scope: ParentNode) => {
  try {
    const { email, phone } = readContact(scope);
    const number = phone?.replaceAll(/[\s.()-]/gu, "");
    const [em, ph] = await Promise.all([
      email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
        ? hash(email)
        : undefined,
      number && /^\+[1-9]\d{7,14}$/u.test(number) ? hash(number) : undefined,
    ]);
    if (!em && !ph) {
      return;
    }
    const source = {
      em: em ? "scrape" : undefined,
      ph: ph ? "scrape" : undefined,
    };
    return {
      aem: em,
      aem_eligible_list: Object.keys(source).filter((key) =>
        key === "em" ? em : ph
      ),
      aem_ph: ph,
      aem_ph_fmt: ph ? "e164" : undefined,
      aem_source: source,
    };
  } catch {
    // Optional matching must never block delivery.
  }
};
