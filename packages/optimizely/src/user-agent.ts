interface Browser {
  id: string;
  version: string | undefined;
}

/**
 * Tokens in order of precedence. Browsers that Optimizely groups under no ID,
 * such as Samsung Internet or an in-app browser, are `unknown`.
 */
const browsers: [pattern: RegExp, id: string][] = [
  [/\bcr(?:mo|ios)\/(?<version>[\w.]+)/iu, "gc"],
  [/edg(?:e|ios|a)?\/(?<version>[\w.]+)/iu, "edge"],
  [/opera mini\/(?<version>[-\w.]+)/iu, "opera"],
  [/opera(?:.+version\/|[/ ]+)(?<version>[\w.]+)/iu, "opera"],
  [/opios[/ ]+(?<version>[\w.]+)/iu, "opera"],
  [/\bopr\/(?<version>[\w.]+)/iu, "opera"],
  [/\b(?:mxbrowser|mxios|maxthon)[/ ]?(?<version>[-\w.]*)/iu, "gc"],
  [/iemobile[/ ]?(?<version>[\d.]*)/iu, "ie"],
  [/(?:ms|\()ie (?<version>[\w.]+)/iu, "ie"],
  [/\bsilk\/(?<version>[-\w.]+)/iu, "gc"],
  [
    /(?:vivaldi|brave|whale|duckduckgo|ddg|klar|focus|qqbrowser|quark(?:pc)?|heytapbrowser)\/(?<version>[-\w.]+)/iu,
    "unknown",
  ],
  [/(?:\buc? ?browser|juc.+ucweb)[/ ]?(?<version>[\w.]+)/iu, "ucbrowser"],
  [/(?:micromessenger|konqueror)\/(?<version>[\w.]+)/iu, "unknown"],
  [/trident.+rv[: ](?<version>[\w.]{1,9})\b.+like gecko/iu, "ie"],
  [/ya(?:search)?browser\/(?<version>[\w.]+)/iu, "gc"],
  [
    /(?:slbrowser|avast|avg|\bopt|coc_coc\w+|coast|miuibrowser)\/(?<version>[\w.]+)/iu,
    "unknown",
  ],
  [/fxios\/(?<version>[\w.-]+)/iu, "ff"],
  [
    /(?:oculus|sailfish|huawei|vivo|pico|samsung)browser\/(?<version>[\w.]+)/iu,
    "unknown",
  ],
  [/electron\/(?<version>[\w.]+) safari/iu, "unknown"],
  [
    /(?:\[linkedinapp\]|fban\/fbios|fb_iab\/fb4a|;fbav\/(?<version>[\w.]+);)/iu,
    "unknown",
  ],
  [/\bchromium[/ ](?<version>[-\w.]+)/iu, "gc"],
  [
    /(?:instagram|snapchat|\bgsa|\bline|kakaotalk|klarna|headlesschrome|musical_ly)[/ _]?(?<version>[-\w.]*)/iu,
    "unknown",
  ],
  [/ wv\).+chrome\/(?<version>[\w.]+)/iu, "gc"],
  [/droid.+ version\/(?<version>[\w.]+)\b.+safari/iu, "unknown"],
  [/chrome\/v?(?<version>[\w.]+)/iu, "gc"],
  [/version\/(?<version>[\w.,]+) .*safari/iu, "safari"],
  [/webkit.+?safari(?:\/(?<version>[\w.]+))?/iu, "safari"],
  [/webkit\/(?<version>[\w.]+)/iu, "safari"],
  [
    /(?:seamonkey|palemoon|waterfox|fennec|camino)\/(?<version>[\w.]+)/iu,
    "unknown",
  ],
  [/(?:firefox|iceweasel)[/ ](?<version>[\w.]+)/iu, "ff"],
];

const platforms: [pattern: RegExp, name: string][] = [
  [/windows phone(?: os)?[/ ]?(?<version>[\d.\w ]*)/iu, "windows phone"],
  [/windows nt (?<version>[\d.]+)/iu, "windows"],
  [/windows/iu, "windows"],
  [/\b(?:ipad|iphone|ipod)\b.*os (?<version>\w+) like mac/iu, "ios"],
  [/cfnetwork\/.+darwin|(?:ipad|iphone|ipod)/iu, "ios"],
  [/mac os x ?(?<version>[\w.]*)/iu, "mac os"],
  [/macintosh/iu, "mac os"],
  [/(?:android)[-/; ]?(?<version>[\d.]*)/iu, "android"],
  [/(?:blackberry)\w*[-/; ]?(?<version>[\d.]*)|\(bb10;/iu, "blackberry"],
  [/tizen[-/; ]?(?<version>[\d.]*)/iu, "tizen"],
  [/kaios[-/; ]?(?<version>[\d.]*)/iu, "kaios"],
  [/web0s;|webos/iu, "webos"],
  [/cros \w+ (?<version>[\w.]+)\b/iu, "chromium os"],
  [/ubuntu[-/ ]?(?<version>[-\w.]*)/iu, "ubuntu"],
  [/fedora[-/ ]?(?<version>[-\w.]*)/iu, "fedora"],
  [/linux(?: arm\w*| x86\w*| ?)(?<version>[\w.]*)/iu, "linux"],
];
/** Marketing versions that Windows reports as kernel versions. */
const windows = {
  "10.0": "10",
  "5.1": "XP",
  "5.2": "XP",
  "6.0": "Vista",
  "6.1": "7",
  "6.2": "8",
  "6.3": "8.1",
  "6.4": "10",
} satisfies Record<string, string>;

const television =
  /smart-?tv|hbbtv|crkey|\baft\w+(?: bui|\))|\bbravia|\broku|apple ?tv|android tv|opera tv|aquos|tv; rv:|shield \w+ tv/iu;
const otherDevice =
  /playstation|xbox|nintendo|\bouya\b|watch(?: ?os[,/]|\d,\d\/)|homepod|\bquest(?: \d)?|\btesla\b|windows iot/iu;
const tablet =
  /\(ipad;|\bipad\d\d?,|nexus (?:7|9|10)\b|\bsm-[ptx]\w{2,4}|pixel (?:c|tablet)\b|\bkf[a-z]{2,}(?: bui|\))|mediapad|\bkindle\/|playbook|\btablet[;/]|\btab[;/]/iu;
const phone =
  /\biphone|\bipod|\bmobile(?:[;/]| [ \w/.]*safari)|\bphone\b|\blumia|\bblackberry|\bbb10;/iu;

const deviceType = (agent: string, platform: string) => {
  if (television.test(agent) || otherDevice.test(agent)) {
    return "other";
  }
  if (tablet.test(agent)) {
    return "tablet";
  }
  if (phone.test(agent)) {
    return "mobile";
  }
  return platform === "android" ? "tablet" : undefined;
};

const firstMatch = (list: [RegExp, string][], agent: string) => {
  for (const [pattern, name] of list) {
    const match = pattern.exec(agent);
    if (match) {
      return { name, version: match.groups?.["version"] || undefined };
    }
  }
  return { name: "unknown", version: undefined };
};

const windowsVersion = (version: string | undefined) =>
  Object.entries(windows).find(([kernel]) => kernel === version)?.[1] ??
  version;

const findPlatform = (agent: string) => {
  const found = firstMatch(platforms, agent);
  const version = found.version?.replaceAll("_", ".");
  return found.name === "windows"
    ? { ...found, version: windowsVersion(version) }
    : { ...found, version };
};

/** Read the browser, platform and device in Optimizely's vocabulary. */
export const readUserAgent = (
  agent: string,
  touchPoints = 0,
  standalone = false
) => {
  const { name: id, version } = firstMatch(browsers, agent);
  const browser: Browser = { id, version };
  const platform = findPlatform(agent);
  // iPadOS asks for desktop pages and calls itself a Macintosh.
  const disguised =
    standalone && touchPoints > 2 && agent.includes("Macintosh;");
  const apple = /\b(?<model>iphone|ipad)\b/iu
    .exec(agent)
    ?.groups?.["model"]?.toLowerCase();
  const model = disguised ? "ipad" : apple;
  const type = model === "ipad" ? "tablet" : deviceType(agent, platform.name);
  const portable =
    type === "mobile" ||
    type === "tablet" ||
    ["android", "blackberry", "ios", "windows phone"].includes(platform.name);
  const device = () => {
    if (model) {
      return model;
    }
    if (type === "tablet") {
      return "tablet";
    }
    return portable ? "mobile" : "desktop";
  };
  const kind = () => {
    if (type === "mobile" || (!type && portable)) {
      return "phone";
    }
    return type ?? "desktop_laptop";
  };
  return {
    browser,
    device: device(),
    deviceType: kind(),
    platform,
  };
};
