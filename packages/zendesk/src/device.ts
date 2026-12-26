type Pattern = readonly [string, RegExp];
const browsers: readonly Pattern[] = [
  ["Edge", /\bEdg(?:e|A|iOS)?\//u],
  ["Opera", /\bOPR\//u],
  ["Firefox", /\b(?:Firefox|FxiOS)\//u],
  ["Chrome", /\b(?:Chrome|CriOS)\//u],
  ["Safari", /\bSafari\//u],
];
const systems: readonly Pattern[] = [
  ["iOS", /iPhone|iPad|iPod/u],
  ["Android", /Android/u],
  ["Windows", /Windows/u],
  ["MacOS", /Mac OS X|Macintosh/u],
  ["Linux", /Linux/u],
];
const devices: readonly Pattern[] = [
  ["iPhone", /iPhone/u],
  ["iPad", /iPad/u],
  ["Android", /Android/u],
  ["Mac", /Macintosh/u],
  ["Windows", /Windows/u],
];
const find = (patterns: readonly Pattern[], agent: string) =>
  patterns.find(([, pattern]) => pattern.test(agent))?.[0] ?? "Unknown";

/** The coarse device description that usage reports carry. */
export const describeDevice = (agent = navigator.userAgent) =>
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  ({
    browser: find(browsers, agent),
    OSVersion: find(systems, agent),
    device: find(devices, agent),
  });

/** Phones show the messenger over the whole page. */
export const isPhone = (agent = navigator.userAgent) =>
  /iPhone|iPod|Android.*Mobile|Windows Phone/u.test(agent);
