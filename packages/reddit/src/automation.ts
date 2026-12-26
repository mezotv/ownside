import { readContactFields } from "@ownside/core/automation";

import { hash, normalizeEmail, normalizePhone } from "./protocol.js";

const once = (text: string, token: string) => text.split(token).length === 2;

// The reference scores input type, formatting and length separately.
export const phoneScore = (raw: string, value: string, typed: boolean) => {
  let score = typed ? 400 : 300;
  const digits = value.replace(/^\+/u, "").length;
  score += digits >= 9 && digits <= 11 ? 50 : 25;
  if (once(raw, "+") && value.startsWith("+")) {
    score += 70;
  }
  if (once(raw, "(")) {
    score += 50;
  }
  if (once(raw, "[")) {
    score += 20;
  }
  if (new Set(raw.match(/[. -]/gu)).size === 1) {
    score += 50;
  }
  return score;
};

export const matchContact = async (scope: ParentNode) => {
  const values = new URLSearchParams();
  try {
    const { email, phone } = readContactFields(scope);
    const normalized = normalizePhone(phone?.value ?? "");
    const [em, pn] = await Promise.all([
      hash(normalizeEmail(email?.value ?? "")),
      hash(normalized),
    ]);
    if (em) {
      values.set("auto_em", (email?.typed ? "400~" : "300~") + em);
    }
    if (pn && phone) {
      values.set(
        "auto_pn",
        `${phoneScore(phone.value, normalized, phone.typed)}~${pn}`
      );
    }
  } catch {
    // A failed digest or unavailable scope must not drop the conversion.
  }
  return values;
};

const sensitive =
  /@|(?:\d[ .+()-]*){7}|\b(?:profile|health|medical|patient|diagnosis)\b/iu;
const trailingHighSurrogate = /[\uD800-\uDBFF]$/u;
const read = (name: string) =>
  document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";
export const pageMetadata = () => {
  const tags = { description: read("description"), keywords: read("keywords") };
  const meta = { title: document.title, ...tags };
  if (
    Object.values(meta).some(
      (value) => value.length > 500 || sensitive.test(value)
    )
  ) {
    return;
  }
  const og = new Map<string, string>();
  for (const element of document.querySelectorAll('meta[property^="og:"]')) {
    const name = element.getAttribute("property")?.toLowerCase().trim();
    const value = element.getAttribute("content")?.trim();
    if (!name || !value || og.has(name)) {
      continue;
    }
    if (name === "og:type" && sensitive.test(value)) {
      return;
    }
    if (
      [
        "og:title",
        "og:description",
        "og:type",
        "og:site_name",
        "og:locale",
      ].includes(name) &&
      !sensitive.test(value)
    ) {
      og.set(name, value.slice(0, 500).replace(trailingHighSurrogate, ""));
    }
  }
  const page = { meta, og: Object.fromEntries(og) };
  return JSON.stringify({ ...page, ld: [] });
};
