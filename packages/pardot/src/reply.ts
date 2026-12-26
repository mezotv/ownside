interface RawReply {
  consentBanner?: string | null;
  cookieDomains?: string[] | null;
  cookieDuration?: number | string | null;
  includeOlark?: boolean;
  includeWistia?: boolean;
  optInStatus?: boolean | null;
  showConsentBanner?: boolean;
  visitorId?: string | number | null;
  "visitorId-hash"?: string | null;
}

const defaultDays = 7;

/** Read the JSON settings in a tracking reply. An empty reply means no settings. */
export const parseReply = (text: string) => {
  let raw: RawReply | null = {};
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    return;
  }
  if (!raw) {
    return;
  }
  const hash = raw["visitorId-hash"];
  const days = Number(raw.cookieDuration);
  return {
    // Null means that Pardot can be asked again. A missing banner is final.
    banner: raw.consentBanner && String(raw.consentBanner),
    cookieDays: days || defaultDays,
    domains: Array.isArray(raw.cookieDomains)
      ? raw.cookieDomains.map(String)
      : [],
    olark: Boolean(raw.includeOlark),
    optedIn: raw.optInStatus,
    showBanner: Boolean(raw.showConsentBanner),
    visitor:
      raw.visitorId && hash
        ? { hash: String(hash), id: String(raw.visitorId) }
        : undefined,
    wistia: Boolean(raw.includeWistia),
  };
};
