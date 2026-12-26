// The first match wins. Browsers built on Chromium also name Chrome.
const browsers = [
  ["Edge", /Edge\/[\d._]+/u],
  ["EdgeChromium", /Edg\/[\d.]+/u],
  ["Chrome", /(?!Chrom.*OPR)Chrom(?:e|ium)\/[\d.]+:?(?:\s|$)/u],
  ["Firefox", /Firefox\/[\d.]+(?:\s|$)/u],
  ["IE", /Trident\/7\.0.*rv:[\d.]+.*\).*Gecko$/u],
  ["Safari", /Version\/[\d._]+.*Safari/u],
] as const;

export const browserName = (agent: string) =>
  browsers.find(([, pattern]) => pattern.test(agent))?.[0] ?? "Unknown";

/** Firefox and Safari block cookies in other sites' requests by default. */
export const allowsThirdPartyCookies = (agent: string) =>
  !["Firefox", "Safari"].includes(browserName(agent));
