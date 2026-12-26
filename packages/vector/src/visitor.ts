import { randomId } from "@ownside/core/crypto";

import type { VectorApi } from "./api.js";
import { isObject, text } from "./json.js";
import type { JsonObject } from "./json.js";
import { pixelStore, sharedVisitor } from "./storage.js";
import type { PixelStore } from "./storage.js";

const month = 2_592_000_000;

/** Account settings that Vector returns for a pixel ID. */
export interface PixelSettings {
  companyLookup: boolean;
  cookieFallback: boolean;
  forceIdentity: boolean;
  forms: string;
  lateIdentity: boolean;
  mode: "multi" | "original";
  outsideUs: string;
  useEnrichment: boolean;
}
export const readSettings = (raw: JsonObject): PixelSettings => ({
  companyLookup: raw.pixelNonUsIpCompanyLookupEnabled === true,
  cookieFallback: Boolean(raw.pixelCookieFallback),
  forceIdentity: Boolean(raw.pixelForceIdentityWaterfall),
  forms: text(raw.pixelFormListening) ?? "us_only",
  lateIdentity: raw.pixelVendorScriptLoading === "after_consent",
  mode: raw.pixelMode === "multi" ? "multi" : "original",
  outsideUs: text(raw.pixelNonUsVisitors) ?? "dont_reveal",
  useEnrichment: Boolean(raw.pixelUseCerebroWaterfall),
});

/** Monthly work runs again when its last run is missing, unreadable or a month old. */
export const isDue = (store: PixelStore, key: string) => {
  const last = Math.trunc(Number(store.read(key) || Number.NaN));
  return Number.isNaN(last) || Date.now() - last > month;
};
export const markDone = (store: PixelStore, key: string) =>
  store.write(key, String(Date.now()));

export const pageSnapshot = () => ({
  referrer: document.referrer,
  title: document.title,
  url: location.href,
});

const legacyKey = "vector_visitor_id";
const readVisitor = (store: PixelStore, useCookie: boolean) => {
  const saved =
    (useCookie ? sharedVisitor.read() : undefined) || store.read("visitor_id");
  if (saved) {
    return saved;
  }
  try {
    const legacy = localStorage.getItem(legacyKey);
    if (legacy) {
      store.write("visitor_id", legacy);
      localStorage.removeItem(legacyKey);
    }
    return legacy;
  } catch {
    return null;
  }
};

export interface VisitorRequest {
  api: VectorApi;
  ipInfo: JsonObject;
  partnerId: string | null;
  pixelId: string;
  store: PixelStore;
  userAgent: string;
}
export interface Visitor {
  created: boolean;
  id: string;
  /** Set when the visitor was created together with its first page visit. */
  visited?: string;
}

const forgetVisitor = (store: PixelStore, useCookie: boolean) => {
  if (useCookie) {
    sharedVisitor.clear();
  }
  store.remove("visitor_id");
  store.remove("visitor_uuid");
};
const forcedKey = (pixelId: string) => `vector_force_rewaterfalled_${pixelId}`;

/**
 * A forced pixel never reuses the older visitor ID. Its first load leaves the
 * saved IDs in place, and each later load removes them.
 */
const savedVisitor = (
  pixelId: string,
  store: PixelStore,
  { cookieFallback, forceIdentity }: PixelSettings
) => {
  if (forceIdentity && store.read(forcedKey(pixelId)) !== "true") {
    store.write(forcedKey(pixelId), "true");
    return null;
  }
  const saved = readVisitor(store, cookieFallback);
  if (!saved) {
    return null;
  }
  if (forceIdentity || isDue(store, "synced_at")) {
    forgetVisitor(store, cookieFallback);
    return null;
  }
  if (cookieFallback && !sharedVisitor.read()) {
    sharedVisitor.write(saved);
  }
  return saved;
};

/** Remove a pixel's saved state. A local opt-out left by removeVisitor stays. */
export const forgetPixel = (pixelId: string) => {
  const store = pixelStore(pixelId);
  for (const key of [
    "visitor_id",
    "visitor_uuid",
    "synced_at",
    "last_identified_id",
    "ip_company_lookup_at",
    "experimental_features",
    forcedKey(pixelId),
  ]) {
    store.remove(key);
  }
  sharedVisitor.clear();
};

/** Find this browser's visitor ID, or ask Vector to create one. */
export const findVisitor = async (
  request: VisitorRequest,
  settings: PixelSettings
): Promise<Visitor> => {
  const { api, ipInfo, partnerId, pixelId, store, userAgent } = request;
  const remember = (id: string) => {
    if (settings.cookieFallback) {
      sharedVisitor.write(id);
    }
    store.write("visitor_id", id);
  };
  const saved = savedVisitor(pixelId, store, settings);
  if (settings.mode === "multi") {
    const id = store.read("visitor_uuid") ?? saved;
    if (id) {
      store.write("visitor_uuid", id);
      return { created: false, id };
    }
    const page = pageSnapshot();
    try {
      const { visitor } = await api.createVisitorVisit(pixelId, {
        ipInfo,
        partnerId,
        referrer: page.referrer,
        title: page.title,
        url: page.url,
        userAgent,
        visitorUuid: randomId(),
      });
      const created = isObject(visitor) ? text(visitor.uuid) : null;
      if (created) {
        remember(created);
        store.write("visitor_uuid", created);
        return { created: true, id: created, visited: page.url };
      }
    } catch {
      // Vector falls back to the older visitor endpoint when this one fails.
    }
    forgetVisitor(store, settings.cookieFallback);
    settings.mode = "original";
  } else if (saved) {
    return { created: false, id: saved };
  }
  const { uuid } = await api.createVisitor(pixelId, { ipInfo, partnerId });
  const id = text(uuid);
  if (!id) {
    throw new Error("Vector returned no visitor ID");
  }
  remember(id);
  return { created: true, id };
};
