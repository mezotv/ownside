import type { Model } from "./model.js";
import { isList, isString, listOf, recordOf } from "./values.js";
import type { LayerValue } from "./values.js";

/** The class of each type, by Google's list for limiting a container. */
const typesByClass = {
  customPixels: "img scp",
  customScripts: "ela html jsm scjs uslt uspt",
  google:
    "adm aev awct awec awud c cid cl ctv d dbg e ecl ehl evl f ga gaawc gaawe gas gclidw gcs googtag gtcs gtes hl html-id j jel k r remm sdl smm sp tg tl u uv v vis ytl",
  nonGoogleIframes: "mpm",
  nonGooglePixels: "m6d mpr sfr tdlc tdsc veip",
};
const classes = new Map(
  Object.entries(typesByClass).flatMap(([name, types]) =>
    types.split(" ").map((type) => [type, name] as const)
  )
);
/** Lists can only name these types themselves. */
const unclassified = new Set(["flc", "fls", "fsl", "lcl", "ts", "zone"]);
const templateClass = "sandboxedScripts";
const classOf = (type: string) => {
  if (unclassified.has(type)) {
    return;
  }
  // Tags of other vendors that the list above leaves out run their scripts.
  return (
    classes.get(type) ??
    (type.startsWith("cvt_") ? templateClass : "nonGoogleScripts")
  );
};

const aliases = {
  cl: ["ecl"],
  ecl: ["cl"],
  ehl: ["hl"],
  gaawc: ["googtag"],
  hl: ["ehl"],
};
const foreign = ["nonGooglePixels", "nonGoogleScripts", "nonGoogleIframes"];
/** What else a name allows. */
const alsoAllowed = new Map(
  Object.entries({
    ...aliases,
    customPixels: ["nonGooglePixels"],
    customScripts: ["html", "customPixels", ...foreign],
    html: ["customScripts", "customPixels", ...foreign],
    nonGoogleIframes: ["nonGooglePixels"],
    nonGoogleScripts: ["nonGooglePixels"],
  })
);
/** What else a name blocks. A type that can do more can also do this. */
const alsoBlocked = new Map(
  Object.entries({
    ...aliases,
    customPixels: ["customScripts", "html"],
    customScripts: ["html"],
    html: ["customScripts"],
    nonGoogleIframes: ["customScripts", "html", "nonGoogleScripts"],
    nonGooglePixels: [
      "customPixels",
      "customScripts",
      "html",
      "nonGoogleScripts",
      "nonGoogleIframes",
    ],
    nonGoogleScripts: ["customScripts", "html"],
  })
);
/** Blocking any of these also stops custom templates, which could do the same. */
const templateBlockers = [
  "google",
  "customPixels",
  "customScripts",
  "html",
  ...foreign,
];

const namesOf = (value: LayerValue) => {
  if (isString(value)) {
    return [value];
  }
  const items = isList(value) ? listOf(value) : Object.values(recordOf(value));
  return items.filter(isString);
};
const expand = (value: LayerValue, related: Map<string, string[]>) =>
  new Set(
    namesOf(value).flatMap((name) => [name, ...(related.get(name) ?? [])])
  );

/** The lists with which a page limits its container, as they are now. */
export const readRestrictions = (model: Model) => {
  const allowed =
    model.getFlat("gtm.allowlist") || model.getFlat("gtm.whitelist");
  const blocked =
    model.getFlat("gtm.blocklist") ||
    model.getFlat("gtm.blacklist") ||
    model.getFlat("tagTypeBlacklist");
  const allows = allowed ? expand(allowed, alsoAllowed) : undefined;
  const blocks = expand(blocked || [], alsoBlocked);
  return (type: string) => {
    const name = classOf(type);
    const isNamed = (names: ReadonlySet<string>) =>
      names.has(type) || (name !== undefined && names.has(name));
    if ((allows && !isNamed(allows)) || isNamed(blocks)) {
      return false;
    }
    return (
      name !== templateClass ||
      allows?.has(templateClass) === true ||
      !templateBlockers.some((item) => blocks.has(item))
    );
  };
};
