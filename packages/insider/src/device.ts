type Navigator = typeof globalThis.navigator & {
  standalone?: boolean;
  vendor?: string;
};

const families =
  /(?<name>yabrowser|opera|chrome|crios|safari|firefox|msie|edge|edg|maxthon|trident|ubrowser|ucbrowser(?=\/))\/?\s*(?<version>\d+)/iu;
// Browsers that also call themselves Chrome, in the order of the check.
const disguised = [
  ["Edge", "Edge"],
  ["Edg", "Edg"],
  ["YaBrowser", "Yandex"],
  ["OPR", "Opera"],
  ["UCBrowser", "UCBrowser"],
  ["SamsungBrowser", "Samsung Internet"],
] as const;
const phone =
  /iphone|ipod|(?:android.*mobile)|(?:android \d{0,2};.*SM-F)|blackberry|opera mini|opera mobi|skyfire|(?:samsung.*mobile)|maemo|windows phone|iemobile|symbian|fennec/iu;
const tablet =
  /ipad|^(?!.*windows nt).*samsung(?!.*mobile)|tablet|android(?!.*mobile)|windows(?!.*phone).*touch|playbook|puffin(?!.*(?:IP|AP|WP))/iu;

const versionOf = (agent: string, name: string) =>
  new RegExp(`\\b${name}/(?<version>\\d+)`, "u").exec(agent)?.groups?.version;

const identify = (agent: string, vendor: string) => {
  const coc = versionOf(agent, "coc_coc_browser");
  if (coc !== undefined || vendor === "Coc Coc") {
    return { name: "CocCoc", version: Number(coc) };
  }
  const found = families.exec(agent)?.groups;
  if (!found) {
    return { name: "", version: -1 };
  }
  const { name = "", version = "" } = found;
  if (/trident/iu.test(name)) {
    const revision = /\brv[ :]+(?<version>\d+)/u.exec(agent)?.groups?.version;
    return { name: "IE", version: Number(revision) };
  }
  if (name === "Chrome") {
    for (const [token, other] of disguised) {
      const special = versionOf(agent, token);
      if (special !== undefined) {
        return { name: other, version: Number(special) };
      }
    }
    return { name, version: Number(version) };
  }
  const own = /version\/(?<version>\d+)/iu.exec(agent)?.groups?.version;
  const chrome = versionOf(agent, "CriOS");
  return {
    name: chrome === undefined ? name : "Chrome",
    version: Number(own ?? chrome ?? version),
  };
};

/** Name the browser and the kind of device the way Insider does. */
export const readDevice = () => {
  // SAFETY: Only optional members are added, and each is checked before use.
  const browser = navigator as Navigator;
  const agent = browser.userAgent;
  const lower = agent.toLowerCase();
  const touches = browser.maxTouchPoints > 0;
  const isMobile =
    phone.test(agent) && (screen.width < 768 || screen.height < 768);
  const longest = Math.max(screen.width, screen.height);
  const isTablet =
    (touches && lower.includes("macintosh")) ||
    (touches &&
      lower.includes("linux x86_64") &&
      lower.includes("x11") &&
      longest >= 768 &&
      longest <= 2000) ||
    (tablet.test(agent) && !isMobile);
  let platform: "mobile" | "tablet" | "web" = "web";
  if (isMobile) {
    platform = "mobile";
  } else if (isTablet) {
    platform = "tablet";
  }
  return {
    ...identify(agent, browser.vendor ?? ""),
    isAndroid: lower.includes("android"),
    isDesktop: !isMobile && !isTablet,
    isIos:
      /iPad|iPhone|iPod/u.test(agent) ||
      (touches && agent.includes("Macintosh")),
    isMobile,
    isStandalone: browser.standalone === true,
    platform,
  };
};
export type Device = ReturnType<typeof readDevice>;

/** Whether another site's page contains this one. */
export const isInForeignFrame = () => {
  if (window.self === window.top) {
    return false;
  }
  try {
    return window.top?.location.host !== location.host;
  } catch {
    return true;
  }
};
