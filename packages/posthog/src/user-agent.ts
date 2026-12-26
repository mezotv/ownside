/** Browser, system and device names in the form PostHog stores them. */
type Rule = [pattern: RegExp, name: string];

const blackberry = /BlackBerry|PlayBook|BB10/iu;
const version = (prefix: string, flags = "u") =>
  new RegExp(`${prefix}(?<version>\\d+(?:\\.\\d+)?)`, flags);
const safariVersion = version("Version/");
const assistantVersion = version("(?:Claude|Codex|ChatGPT)\\/");

const browsers: Rule[] = [
  [/ OPR\/.*Mini|Mini.* OPR\//u, "Opera Mini"],
  [/ OPR\//u, "Opera"],
  [blackberry, "BlackBerry"],
  [/IEMobile|WPDesktop/u, "Internet Explorer Mobile"],
  [/OculusBrowser/u, "Oculus Browser"],
  [/SamsungBrowser/u, "Samsung Internet"],
  [/Edge|Edg\/|EdgA\/|EdgiOS\//u, "Microsoft Edge"],
  [/Vivaldi\//u, "Vivaldi"],
  [/YaBrowser\//u, "Yandex"],
  [/Whale\//u, "Whale"],
  [/^(?!.*MicroMessenger).*QQBrowser\//iu, "QQ Browser"],
  [/DuckDuckGo\/|Ddg\//u, "DuckDuckGo"],
  [/Claude\//u, "Claude"],
  [/Codex\//u, "Codex"],
  [/ChatGPT\//u, "ChatGPT"],
  [/FBIOS/u, "Facebook Mobile"],
  [/UCWEB|UCBrowser/u, "UC Browser"],
  [/CriOS/u, "Chrome iOS"],
  [/CrMo|Chrome/u, "Chrome"],
  [/^(?=.*Android).*Safari/u, "Android Mobile"],
  [/FxiOS/u, "Firefox iOS"],
  [/konqueror/iu, "Konqueror"],
  [/Brave\//u, "Brave"],
];
const laterBrowsers: Rule[] = [
  [/PaleMoon\//u, "Pale Moon"],
  [/Waterfox\//u, "Waterfox"],
  [/Firefox/u, "Firefox"],
  [/MSIE|Trident\//u, "Internet Explorer"],
  [/Gecko/u, "Firefox"],
];
const browserVersions = new Map<string, RegExp[]>(
  Object.entries({
    "Android Mobile": [version("android\\s", "iu")],
    BlackBerry: [version("BlackBerry "), safariVersion],
    Brave: [version("Brave\\/")],
    ChatGPT: [assistantVersion],
    Chrome: [version("(?:Chrome|CrMo)\\/")],
    "Chrome iOS": [version("CriOS\\/")],
    Claude: [assistantVersion],
    Codex: [assistantVersion],
    DuckDuckGo: [version("(?:DuckDuckGo|Ddg)\\/")],
    Firefox: [version("Firefox\\/")],
    "Firefox iOS": [version("FxiOS\\/")],
    "Google Search App": [version("GSA\\/")],
    "Internet Explorer": [version("(?:rv:|MSIE )")],
    "Internet Explorer Mobile": [version("rv:")],
    Konqueror: [version("Konqueror[:/]?", "iu")],
    "Microsoft Edge": [version("Edg(?:e|A|iOS)?\\/")],
    "Mobile Safari": [safariVersion],
    "Oculus Browser": [version("OculusBrowser\\/")],
    Opera: [version("(?:Opera|OPR)\\/")],
    "Pale Moon": [version("PaleMoon\\/")],
    "QQ Browser": [version("M?QQBrowser\\/")],
    Safari: [safariVersion],
    "Samsung Internet": [version("SamsungBrowser\\/")],
    "UC Browser": [version("(?:UCBrowser|UCWEB)\\/")],
    Vivaldi: [version("Vivaldi\\/")],
    Waterfox: [version("Waterfox\\/")],
    Whale: [version("Whale\\/")],
    Yandex: [version("YaBrowser\\/")],
  })
);

const pick = (agent: string, rules: readonly Rule[]) =>
  rules.find(([pattern]) => pattern.test(agent))?.[1];
const isSafari = (agent: string, vendor: string) =>
  vendor.includes("Apple") ||
  (agent.includes("Safari") && !/Chrome|Android/u.test(agent));

export interface BrowserHints {
  brave?: boolean;
  googleSearchApp?: boolean;
  vendor?: string;
}
export const detectBrowser = (agent: string, hints: BrowserHints = {}) => {
  if (hints.brave) {
    return "Brave";
  }
  if (hints.googleSearchApp && agent.includes("GSA/")) {
    return "Google Search App";
  }
  const first = pick(agent, browsers);
  if (first) {
    return first;
  }
  if (isSafari(agent, hints.vendor ?? "")) {
    return agent.includes("Mobile") ? "Mobile Safari" : "Safari";
  }
  return pick(agent, laterBrowsers) ?? "";
};
export const detectBrowserVersion = (agent: string, browser: string) => {
  for (const pattern of browserVersions.get(browser) ?? []) {
    const found = pattern.exec(agent)?.groups?.version;
    if (found) {
      return Number(found);
    }
  }
  return null;
};

const windowsVersions = new Map<string, string>(
  Object.entries({
    "10.0": "10",
    "5.0": "2000",
    "5.1": "XP",
    "5.2": "XP",
    "6.0": "Vista",
    "6.1": "7",
    "6.2": "8",
    "6.3": "8.1",
    "6.4": "10",
    "NT3.51": "NT 3.11",
    "NT4.0": "NT 4.0",
  })
);
const describeWindows = (agent: string): [string, string] => {
  if (/Phone|WPDesktop/u.test(agent)) {
    return ["Windows Phone", ""];
  }
  if (agent.includes("Mobile") && !/IEMobile\b/u.test(agent)) {
    return ["Windows Mobile", ""];
  }
  const number = /Windows NT (?<number>[0-9.]+)/iu.exec(agent)?.groups?.number;
  if (!number) {
    return ["Windows", ""];
  }
  return [
    "Windows",
    /arm/iu.test(agent) ? "RT" : (windowsVersions.get(number) ?? ""),
  ];
};
const dotted = (parts: readonly (string | undefined)[]) =>
  parts[0] ? [parts[0], parts[1], parts[2] ?? "0"].join(".") : "";

const release = (agent: string, pattern: RegExp) => {
  const { major, minor, patch } = pattern.exec(agent)?.groups ?? {};
  return dotted([major, minor, patch]);
};

const systems: [pattern: RegExp, name: string, version?: RegExp][] = [
  [/Nintendo/iu, "Nintendo"],
  [/PlayStation/iu, "PlayStation"],
  [blackberry, "BlackBerry"],
  [/Windows/iu, "Windows"],
  [
    /iPhone|(?:iPad|iPod).*?OS \d+_\d+/u,
    "iOS",
    /(?:iPhone|iPad|iPod).*?OS (?<major>\d+)_(?<minor>\d+)_?(?<patch>\d+)?/u,
  ],
  [/watch.*\/\d+\.\d+\.\d+|watch os,\d+\.\d+,/iu, "watchOS"],
  [
    /Android/iu,
    "Android",
    /Android (?<major>\d+)\.(?<minor>\d+)\.?(?<patch>\d+)?/iu,
  ],
  [
    /Mac/iu,
    "Mac OS X",
    /Mac OS X (?<major>\d+)[_.](?<minor>\d+)[_.]?(?<patch>\d+)?/iu,
  ],
  [/CrOS/u, "Chrome OS"],
  [/Linux|debian/iu, "Linux"],
];
export const detectSystem = (agent: string): [string, string] => {
  const xbox = /Xbox; Xbox (?<model>.*?)[);]/iu.exec(agent);
  if (xbox) {
    return ["Xbox", xbox.groups?.model ?? ""];
  }
  const [, name = "", pattern] =
    systems.find(([system]) => system.test(agent)) ?? [];
  if (name === "Windows") {
    return describeWindows(agent);
  }
  if (name === "watchOS") {
    const watch =
      /watch.*\/(?<full>\d+\.\d+\.\d+)|watch os,(?<short>\d+\.\d+),/iu.exec(
        agent
      )?.groups;
    return [name, watch?.full ?? watch?.short ?? ""];
  }
  return [name, pattern ? release(agent, pattern) : ""];
};

const androidPhones = [
  /^(?=.*Mobile)(?!.*(?:9138B|TB782B|Nexus [97]|pixel c|HUAWEISHT|BTV|noble nook|smart ultra 6))/iu,
  /^(?!.*pixel c).*pixel[\daxl ]{1,6}/iu,
  /huaweimed-al00|tah-|APA|SM-G92|i980|zte|U304AA/iu,
  /^(?!.*QTAQZ3).*lmy47v/iu,
];
const devices: Rule[] = [
  [/Nintendo \w+/iu, "Nintendo"],
  [/PlayStation \w+/iu, "PlayStation"],
  [/Xbox/iu, "Xbox"],
  [/Ouya/iu, "Ouya"],
  [/Windows Phone|WPDesktop/iu, "Windows Phone"],
  [/iPad/u, "iPad"],
  [/iPod/u, "iPod Touch"],
  [/iPhone/u, "iPhone"],
  [/watch(?: ?os[,/]|\d,\d\/)[\d.]+/iu, "Apple Watch"],
  [blackberry, "BlackBerry"],
  [/kobo\s(?:ereader|touch)/iu, "Kobo"],
  [/Nokia/iu, "Nokia"],
  [/(?:kf[a-z]{2}wi|aeo[c-r]{2})(?: bui|\))/iu, "Kindle Fire"],
  [/kf[a-z]+(?: bui|\)).+silk\//iu, "Kindle Fire"],
];
export const detectDevice = (agent: string) => {
  const known = pick(agent, devices);
  if (known) {
    return known;
  }
  if (/Android|ZTE/iu.test(agent)) {
    return androidPhones.some((pattern) => pattern.test(agent))
      ? "Android"
      : "Android Tablet";
  }
  if (/pda|Mobile/iu.test(agent)) {
    return "Generic mobile";
  }
  return /^(?!.*Tablet pc).*Tablet/iu.test(agent) ? "Generic tablet" : "";
};

export interface ScreenHints {
  maxTouchPoints: number;
  platform: string | undefined;
  ratio: number;
  height: number;
  width: number;
}
const tablets = new Set([
  "iPad",
  "Android Tablet",
  "Kobo",
  "Kindle Fire",
  "Generic tablet",
]);
const consoles = new Set(["Nintendo", "Xbox", "PlayStation", "Ouya"]);
export const detectDeviceType = (agent: string, screen: ScreenHints) => {
  const device = detectDevice(agent);
  if (tablets.has(device)) {
    return "Tablet";
  }
  if (consoles.has(device)) {
    return "Console";
  }
  if (device === "Apple Watch") {
    return "Wearable";
  }
  if (device) {
    return "Mobile";
  }
  // Android browsers in desktop mode hide the device, but their client hints do not.
  if (screen.platform === "Android" && screen.maxTouchPoints > 0) {
    const shortest = Math.min(screen.width, screen.height) / screen.ratio;
    return shortest < 600 ? "Mobile" : "Tablet";
  }
  return "Desktop";
};

const facebookVersion = /\bFBAV\/(?<version>\d+(?:\.\d+)*)/iu;
const apps: [pattern: RegExp, name: string, version?: RegExp][] = [
  [/\bInstagram(?:[ /](?<version>\d+(?:\.\d+)*))?\b/iu, "Instagram"],
  [/\bBarcelona[ /](?<version>\d+(?:\.\d+)*)?/iu, "Threads"],
  [
    /\b(?:MessengerForiOS|(?:FBAN|FB_IAB)\/Orca-Android)\b/iu,
    "Messenger",
    facebookVersion,
  ],
  [/\bFBAN\/EMA\b/iu, "Facebook Lite", facebookVersion],
  [
    /\b(?:FBIOS|(?:FBAN|FB_IAB)\/(?:FB4A|FBIOS))\b/iu,
    "Facebook",
    facebookVersion,
  ],
  [/\bLinkedInApp(?:\]?\/(?<version>\d+(?:\.\d+)*))?\b/iu, "LinkedIn"],
  [
    /\bTwitter(?:Android| for (?:iPhone|iPad|Android))(?:\/(?<version>\d+(?:\.\d+)*))?\b/iu,
    "Twitter",
  ],
  [
    /\b(?:musical_ly|trill)(?:[_/](?<version>\d+\.\d+(?:\.\d+)*))?(?=\b|_)/iu,
    "TikTok",
    /\bapp_version\/(?<version>\d+(?:\.\d+)*)/iu,
  ],
  [/\b(?:MicroMessenger|WeChat)\/(?<version>\d+(?:\.\d+)*)?/iu, "WeChat"],
  [/\bLine\/(?<version>\d+(?:\.\d+)*)?/iu, "Line"],
  [/\bGSA\/(?<version>\d+(?:\.\d+)*)?/iu, "Google"],
  [
    /\[Pinterest\/(?:iOS|Android)\b|\bPinterest(?: for (?:Android(?: Tablet)?|iOS))?\/(?<version>\d+(?:\.\d+)*)/iu,
    "Pinterest",
  ],
  [/\b(?:WA4A|WAiOS)\/(?<version>\d+(?:\.\d+)*)?/iu, "WhatsApp"],
  [/\bSnapchat[ /](?<version>\d+(?:\.\d+)*)?/iu, "Snapchat"],
  [/\bBing(?:Web|Sapphire)\/(?<version>\d+(?:\.\d+)*)?/iu, "Bing"],
  [
    /\bNAVER\(inapp; search;/iu,
    "Naver",
    /\bNAVER\(inapp; search;[^;)]*; (?<version>\d+(?:\.\d+)*)/iu,
  ],
  [/\bKAKAOTALK[ /](?<version>\d+\.\d+(?:\.\d+)*)?/iu, "KakaoTalk"],
];
/** Name the app whose built-in browser shows the page. */
export const detectApp = (agent: string): [string, string] => {
  for (const [pattern, name, versionPattern] of apps) {
    const match = pattern.exec(agent);
    if (match) {
      const detail = versionPattern?.exec(agent) ?? match;
      return [name, detail.groups?.version ?? ""];
    }
  }
  return ["", ""];
};

const crawlers =
  /amazonbot|amazonproductbot|app\.hypefactors\.com|applebot|archive\.org_bot|awariobot|backlinksextendedbot|baiduspider|bingbot|bingpreview|chrome-lighthouse|dataforseobot|deepscan|duckduckbot|facebookexternal|facebookcatalog|http:\/\/yandex\.com\/bots|hubspot|ia_archiver|leikibot|linkedinbot|meta-externalagent|mj12bot|msnbot|nessus|petalbot|pinterestbot|prerender|rogerbot|screaming frog|sebot-wa|sitebulb|slackbot|slurp|trendictionbot|turnitin|twitterbot|vercel-screenshot|vercelbot|yandexbot|zoombot|bot\.htm|bot\.php|\(bot;|bot\/|crawler|ahrefsbot|ahrefssiteaudit|semrushbot|siteauditbot|splitsignalbot|gptbot|oai-searchbot|chatgpt-user|perplexitybot|better uptime bot|sentryuptimebot|uptimerobot|headlesschrome|lightpanda|cypress|google-hoteladsverifier|adsbot-google|apis-google|duplexweb-google|feedfetcher-google|google favicon|google web preview|google-read-aloud|googlebot|googleother|google-cloudvertexbot|googleweblight|mediapartners-google|storebot-google|google-inspectiontool|bytespider/iu;
/** Recognize crawlers and browser automation, plus names the page adds. */
export const isBotAgent = (agent: string, extra: readonly string[] = []) =>
  crawlers.test(agent) ||
  extra.some((name) => agent.toLowerCase().includes(name.toLowerCase()));
