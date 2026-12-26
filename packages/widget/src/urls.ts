const linkProtocols = new Set(["http:", "https:", "mailto:", "tel:"]);
const mediaProtocols = new Set(["https:", "blob:"]);

const resolve = (value: string, allowed: ReadonlySet<string>) => {
  const trimmed = value.trim();
  const base = globalThis.location?.href;
  if (!trimmed || !URL.canParse(trimmed, base)) {
    return;
  }
  const url = new URL(trimmed, base);
  return allowed.has(url.protocol) ? url.href : undefined;
};

/** Return an absolute link, or nothing for script and data URLs. */
export const safeLink = (value: string) => resolve(value, linkProtocols);

/** Return an image or attachment address. Only encrypted and local blob URLs pass. */
export const safeMedia = (value: string) => resolve(value, mediaProtocols);
