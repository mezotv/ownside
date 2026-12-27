export const campaignTags = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

/** Text that can hold an address, a parameter or an email. */
const unsafe = /[=?&#@]|%[\da-f]{2}/iu;
/** A campaign value that is safe to store and send, or null. */
export const safeTag = (value: string | null | undefined) =>
  value && !unsafe.test(value) ? value : null;

const parse = (address: string) =>
  URL.canParse(address) ? new URL(address) : undefined;

/**
 * All five UTM tags of an address, or undefined without any. A new campaign
 * replaces every tag of the last one, so absent and unsafe tags are null.
 */
export const campaignOf = (address: string) => {
  const query = parse(address)?.searchParams;
  if (!query || !campaignTags.some((name) => query.get(name))) {
    return;
  }
  return Object.fromEntries(
    campaignTags.map((name) => [name, safeTag(query.get(name))])
  );
};

/**
 * Keep the site, the path and the UTM tags. Everything else in an address can
 * identify a person or an ad click.
 */
export const cleanAddress = (address: string) => {
  const url = parse(address);
  if (!url) {
    return address.split(/[?#]/u)[0] ?? "";
  }
  const kept = new URLSearchParams();
  for (const [name, value] of Object.entries(campaignOf(address) ?? {})) {
    if (value !== null) {
      kept.set(name, value);
    }
  }
  const query = kept.toString();
  return `${url.protocol}//${url.host}${url.pathname}${query && `?${query}`}`;
};
