import { isSha256, sha256 } from "@ownside/core/crypto";

import type {
  RedditProduct,
  RedditEvent,
  RedditInit,
  RedditIdentity,
} from "./types.js";

const emailPattern =
  /^[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/iu;
const phonePattern = /^\+?\d{4,18}$/u;
const adPattern = /^[\da-f]{32}$/iu;
const extension = /(?:ext|x|anexo|#|poste|int)/iu;
const placeholder = /^<(?:EMAIL|PHONE-NUMBER|AAID|IDFA|EXTERNAL-ID)-HERE>$/u;
const invalidEmail = "0".repeat(64);
const invalidPhone = "2".padStart(64, "0");
const missing = "1".padStart(64, "0");

export const normalizeEmail = (raw: string) => {
  if (!emailPattern.test(raw)) {
    return "";
  }
  const [name, domain] = raw.toLowerCase().split("@");
  const base = name?.split("+")[0]?.replaceAll(".", "");
  return `${base}@${domain}`;
};
export const normalizePhone = (raw: string) => {
  const phone = raw.trim().split(extension)[0] ?? "";
  const value =
    (phone.startsWith("+") ? "+" : "") + phone.replaceAll(/\D/gu, "");
  return phonePattern.test(value) ? value : "";
};
export const hash = async (raw?: string | number) => {
  if (raw === undefined || raw === "") {
    return "";
  }
  const value = String(raw);
  if (isSha256(value)) {
    return value.toLowerCase();
  }
  if (!globalThis.crypto?.subtle) {
    return "";
  }
  return await sha256(value);
};
const normalizeId = (
  raw: string,
  key: "em" | "pn" | "idfa" | "aaid" | "external_id"
) => {
  if (!raw || isSha256(raw)) {
    return raw;
  }
  if (placeholder.test(raw)) {
    return missing;
  }
  if (key === "em") {
    return normalizeEmail(raw) || invalidEmail;
  }
  if (key === "pn") {
    return normalizePhone(raw) || invalidPhone;
  }
  if (key === "external_id") {
    return raw;
  }
  const compact = raw.replaceAll("-", "");
  if (!adPattern.test(compact) || compact === "0".repeat(32)) {
    return "";
  }
  return key === "idfa" ? raw.toUpperCase() : raw.toLowerCase();
};

export const identify = async (data: RedditIdentity) => {
  const values = {
    aaid: data.aaid,
    em: data.email,
    external_id: data.externalId,
    idfa: data.idfa,
    pn: data.phoneNumber,
  };
  const identifiers = new Map<string, string>();
  const keys = ["aaid", "em", "external_id", "idfa", "pn"] as const;
  await Promise.all(
    keys.map(async (key) => {
      const digest = await hash(normalizeId(String(values[key] ?? ""), key));
      if (digest) {
        identifiers.set(key, digest);
      }
    })
  );
  if (data.leadIds !== undefined) {
    const list = Array.isArray(data.leadIds) ? data.leadIds : [data.leadIds];
    const ids = list
      .map((id) => String(id).trim().slice(0, 100))
      .filter(Boolean)
      .slice(0, 10);
    if (ids.length) {
      identifiers.set("lead_ids", ids.join(","));
    }
  }
  return identifiers;
};
export const persistable = (value: string) =>
  isSha256(value) &&
  value !== invalidEmail &&
  value !== invalidPhone &&
  value !== missing;

export const add = (
  fields: URLSearchParams,
  key: string,
  value?: string | number
) => {
  if (value !== undefined && value !== "") {
    fields.set(key, String(value));
  }
};
const parseProducts = (raw: RedditEvent["products"]) => {
  if (!raw) {
    return [];
  }
  try {
    const parsed: RedditProduct | RedditProduct[] =
      String(raw) === raw ? JSON.parse(String(raw)) : raw;
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
};
const productFields = (source: RedditProduct) => {
  const product: RedditProduct = {};
  if (
    source.id &&
    (Number.isFinite(source.id) || String(source.id) === source.id)
  ) {
    product.id = String(source.id);
  }
  if (
    source.itemGroupId !== undefined &&
    source.itemGroupId !== "" &&
    (Number.isFinite(source.itemGroupId) ||
      String(source.itemGroupId) === source.itemGroupId)
  ) {
    product.itemGroupId = String(source.itemGroupId);
  }
  if (source.name && String(source.name) === source.name) {
    product.name = source.name;
  }
  if (source.category && String(source.category) === source.category) {
    product.category = source.category;
  }
  if (source.quantity && Number.isFinite(Number(source.quantity))) {
    product.quantity = source.quantity;
  }
  if (source.itemPrice && Number.isFinite(Number(source.itemPrice))) {
    product.itemPrice = source.itemPrice;
  }
  return product;
};
export const eventFields = async (event: RedditEvent, decimal: boolean) => {
  const result = new URLSearchParams();
  add(result, "m.itemCount", event.itemCount);
  add(result, decimal ? "m.valueDecimal" : "m.value", event.value);
  add(result, "m.currency", event.currency);
  add(result, "m.transactionId", event.transactionId);
  add(result, "m.orderId", String(event.orderId ?? "").slice(0, 100));
  add(
    result,
    "m.customEventName",
    [...(event.customEventName ?? "")].slice(0, 128).join("")
  );
  const products = parseProducts(event.products)
    .filter(Boolean)
    .map(productFields)
    .filter((product) => Object.keys(product).length);
  if (products.length) {
    result.set("m.products", JSON.stringify(products));
  }
  add(result, "m.conversionId", await hash(event.conversionId));
  add(result, "trigger_id", event.triggerId);
  return result;
};
export const initFields = (
  options: RedditInit,
  screen: Pick<Screen, "width" | "height">
) => {
  const params = new URLSearchParams();
  params.set("integration", options.integration === "gtm" ? "gtm" : "reddit");
  add(params, "partner", options.partner);
  add(params, "partner_version", options.partner_version);
  add(params, "opt_out", Number(Boolean(options.optOut)));
  add(params, "sh", Math.max(screen.width, screen.height));
  add(params, "sw", Math.min(screen.width, screen.height));
  params.set("v", "rdt_ee540af4");
  add(
    params,
    "dpm",
    String(options.dpm ?? "")
      .split(",")
      .map((s) => s.trim())
      .join(",")
  );
  add(params, "dpcc", options.dpcc?.trim());
  add(params, "dprc", options.dprc?.trim());
  return params;
};
