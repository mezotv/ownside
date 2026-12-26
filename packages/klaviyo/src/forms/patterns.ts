const matches = (pattern: string, address: string) => {
  const source = pattern
    .replace(/\/$/u, "")
    .split("*")
    .map((part) => part.replaceAll(/[$()+.?[\\\]^{|}]/gu, String.raw`\$&`))
    .join(".*");
  return new RegExp(`^${source}/?$`, "iu").test(address);
};

const campaign = "*(?=.*utm_";
/** Klaviyo writes campaign rules as "*(?=.*utm_source=mail)*". */
const matchesCampaign = (pattern: string, page: URL) => {
  const rule = /(?<name>utm_\w+)=(?<value>[^&)*]*)/u.exec(pattern)?.groups;
  return (
    rule?.name !== undefined && page.searchParams.get(rule.name) === rule.value
  );
};

const matchesPage = (pattern: string, page: URL) =>
  matches(pattern, page.href) ||
  (pattern.startsWith("/") && matches(pattern, page.pathname));

const isUsed = (pattern: string) => pattern !== "**";
const isCampaign = (pattern: string) => pattern.includes(campaign);
/** Decide whether a form may show on a page. A blocked address always wins. */
export const allowsPage = (
  allowed: readonly string[],
  blocked: readonly string[],
  page: URL
) => {
  const matchesAny = (pattern: string) =>
    isCampaign(pattern)
      ? matchesCampaign(pattern, page)
      : matchesPage(pattern, page);
  if (blocked.filter(isUsed).some(matchesAny)) {
    return false;
  }
  const used = allowed.filter(isUsed);
  const campaigns = used.filter(isCampaign);
  const addresses = used.filter((pattern) => !isCampaign(pattern));
  return (
    campaigns.every((pattern) => matchesCampaign(pattern, page)) &&
    (addresses.length === 0 ||
      addresses.some((pattern) => matchesPage(pattern, page)))
  );
};
