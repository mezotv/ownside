interface HintNavigator extends Navigator {
  userAgentData?: {
    brands?: { brand: string; version: string }[];
    platform?: string;
  };
}
interface Browser {
  /** The name that client hints use. */
  brand: string;
  name: string;
  pattern: RegExp;
}
// Many browsers also name Chrome or Safari, so those come last.
const browsers: readonly Browser[] = [
  {
    brand: "Samsung Internet",
    name: "Samsung Internet",
    pattern: /SamsungBrowser\/(?<major>\d+)/u,
  },
  {
    brand: "Opera",
    name: "Opera",
    pattern: /(?:OPR|Opera|OPiOS)\/(?<major>\d+)/u,
  },
  {
    brand: "Microsoft Edge",
    name: "Edge",
    pattern: /(?:Edg|EdgA|EdgiOS|Edge)\/(?<major>\d+)/u,
  },
  {
    brand: "Firefox",
    name: "Firefox",
    pattern: /(?:Firefox|FxiOS)\/(?<major>\d+)/u,
  },
  {
    brand: "Google Chrome",
    name: "Chrome",
    pattern: /(?:Chrome|Chromium|CriOS)\/(?<major>\d+)/u,
  },
  {
    brand: "Safari",
    name: "Safari",
    pattern: /Version\/(?<major>\d+).*Safari\//u,
  },
];

const hintedSystems = new Map([
  ["Android", "Android"],
  ["Chrome OS", "ChromeOS"],
  ["ChromeOS", "ChromeOS"],
  ["Linux", "Linux"],
  ["Windows", "Windows"],
  ["iOS", "iOS"],
  ["iPadOS", "iPadOS"],
  ["macOS", "macOS"],
]);
const systems: readonly [RegExp, string][] = [
  [/iPhone|iPod/u, "iOS"],
  [/Android/u, "Android"],
  [/CrOS/u, "ChromeOS"],
  [/Windows/u, "Windows"],
  [/Macintosh|Mac OS X/u, "macOS"],
  [/Linux/u, "Linux"],
];
const systemOf = ({
  maxTouchPoints = 0,
  userAgent,
  userAgentData,
}: HintNavigator) => {
  // An iPad can call itself a Mac, but no Mac has a touch screen.
  if (
    userAgent.includes("iPad") ||
    (userAgent.includes("Macintosh") && maxTouchPoints > 1)
  ) {
    return "iPadOS";
  }
  return (
    hintedSystems.get(userAgentData?.platform ?? "") ??
    systems.find(([pattern]) => pattern.test(userAgent))?.[1] ??
    "Other"
  );
};

export interface BrowserVersion {
  browser: string;
  browser_version?: string;
  os: string;
}
/** Name the browser, its major version and the system. */
export const browserVersion = (): BrowserVersion => {
  const agent: HintNavigator = navigator;
  const os = systemOf(agent);
  const { userAgent } = agent;
  const hinted = (brand: string) =>
    agent.userAgentData?.brands
      ?.find((item) => item.brand === brand)
      ?.version.match(/^\d+/u)?.[0];
  for (const { brand, name } of browsers) {
    const version = hinted(brand);
    if (version) {
      return { browser: name, browser_version: version, os };
    }
  }
  const chromium = hinted("Chromium");
  for (const { name, pattern } of browsers) {
    const major = pattern.exec(userAgent)?.groups?.major;
    if (major) {
      const version = name === "Chrome" ? (chromium ?? major) : major;
      return { browser: name, browser_version: version, os };
    }
  }
  if (chromium) {
    return { browser: "Chrome", browser_version: chromium, os };
  }
  // A page on the home screen of iOS leaves the browser out.
  const standalone =
    (os === "iOS" || os === "iPadOS") &&
    /AppleWebKit.*Mobile\//u.test(userAgent);
  return { browser: standalone ? "Safari" : "Other", os };
};
