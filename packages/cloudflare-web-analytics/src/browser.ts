/** Versions of the browser, its engine and the operating system. */
export interface BrowserInfo {
  be?: "Blink" | "Gecko" | "WebKit";
  bev?: string;
  bv?: string;
  ov?: string;
}

interface ClientHints {
  getHighEntropyValues?: (
    names: string[]
  ) => Promise<{ platformVersion?: string }>;
  platform?: string;
}
interface HintingNavigator extends Navigator {
  userAgentData?: ClientHints;
}

/** Keep only as much of the version as Cloudflare reports. */
export const systemVersion = (platform: string, version: string) => {
  const parts = version.replaceAll("_", ".").split(".");
  const [major = "", minor] = parts;
  if (platform === "Windows") {
    // Windows 11 reports 13 or more, and Windows 10 reports 1 to 10.
    if (Number(major) >= 13) {
      return "11";
    }
    return Number(major) >= 1 ? "10" : major;
  }
  return ["iOS", "macOS"].includes(platform) && minor !== undefined
    ? `${major}.${minor}`
    : major;
};

const has = (agent: string, ...names: string[]) =>
  names.some((name) => agent.includes(`${name}/`));

export const parseAgent = (agent: string): BrowserInfo => {
  const find = (pattern: RegExp) => pattern.exec(agent)?.groups?.version;
  const info: BrowserInfo = {};
  const assign = (name: "bev" | "bv" | "ov", value: string | undefined) => {
    if (value) {
      info[name] = value;
    }
  };
  const mobileSystem = () => find(/CPU (?:iPhone )?OS (?<version>\d+[._\d]*)/u);
  if (has(agent, "Chrome", "Chromium")) {
    const version =
      find(/Chrome\/(?<version>\d+)/u) ?? find(/Chromium\/(?<version>\d+)/u);
    info.be = "Blink";
    assign("bev", version);
    assign("bv", version);
  } else if (has(agent, "Firefox", "Gecko")) {
    const system = find(/Mac OS X (?<version>\d+[._\d]*)/u);
    info.be = "Gecko";
    assign("bev", find(/rv:(?<version>\d+)/u));
    assign("bv", find(/Firefox\/(?<version>\d+)/u));
    assign("ov", system && systemVersion("macOS", system));
  } else if (has(agent, "AppleWebKit")) {
    const safari = find(/Version\/(?<version>\d+(?:\.\d+)?)/u);
    const hosted = has(agent, "CriOS", "FxiOS");
    const system = mobileSystem();
    info.be = "WebKit";
    assign("bev", find(/AppleWebKit\/(?<version>\d+(?:\.\d+)?)/u));
    assign("bv", find(/(?:CriOS|FxiOS)\/(?<version>\d+)/u) ?? safari);
    // Safari's own version follows the system version.
    assign(
      "ov",
      (hosted ? undefined : safari) ?? (system && systemVersion("iOS", system))
    );
  }
  return info;
};

/** Read the browser versions. The exact system version arrives later, where available. */
export const describeBrowser = () => {
  const info = parseAgent(navigator.userAgent);
  const { userAgentData: hints }: HintingNavigator = navigator;
  const refine = async () => {
    try {
      const values = await hints?.getHighEntropyValues?.(["platformVersion"]);
      if (values?.platformVersion) {
        info.ov = systemVersion(hints?.platform ?? "", values.platformVersion);
      }
    } catch {
      // The browser may refuse to share the version.
    }
  };
  refine();
  return info;
};
