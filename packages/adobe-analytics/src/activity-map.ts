import { memberOf } from "@ownside/core/forms";

import {
  attributeOf,
  isDraft,
  isSecret,
  textWithoutDrafts,
} from "./page-safety.js";
import { enroll } from "./page.js";
import type { Page } from "./page.js";
import { tidyText } from "./tracker-text.js";
import { isElement, textIn } from "./tracker-types.js";
import type { Member, Tracker, TrackerModule } from "./tracker-types.js";

const hidden = new Set(["CANVAS", "LINK", "SCRIPT", "STYLE"]);
/** The value of these inputs is a label. Other values belong to the visitor. */
const labelled = new Set(["button", "image", "reset", "submit"]);
const short = (text: string | null | undefined) =>
  text ? tidyText(text).slice(0, 254) : "";

export interface ActivityMap extends TrackerModule {
  _c: string;
  link: (element: Member, name?: string) => string | undefined;
  linkExclusions?: string;
  region: (element: Member) => string | undefined;
  regionExclusions?: string;
  regionIDAttribute?: string;
  scrollReachSelector?: string;
  trackScrollReach?: boolean;
}

/** Find the first label below an element: alternative text, a title or an image. */
const labelIn = (node: Element): string => {
  const name = memberOf(node, "nodeName").toUpperCase();
  if (hidden.has(name) || isDraft(node)) {
    return "";
  }
  const own =
    attributeOf(node, "alt") ||
    attributeOf(node, "title") ||
    (name === "IMG" && attributeOf(node, "src"));
  if (own) {
    return own;
  }
  for (const child of memberOf(node, "children")) {
    const label = labelIn(child);
    if (label) {
      return label;
    }
  }
  return "";
};

/** The value that an onclick handler assigns to `s_objectID`. */
const assigned = (handler: string, name: string) => {
  const rest = handler.slice(handler.indexOf(name) + name.length);
  const found =
    handler.includes(name) &&
    /(?<quote>["'])(?<value>(?:\\.|(?!\k<quote>).)*)\k<quote>/su.exec(rest);
  return found ? (found.groups?.value ?? "").replaceAll("\\", "") : "";
};

const accept = (text: string, exclusions?: string) =>
  text && exclusions?.split(",").some((word) => word && text.includes(word))
    ? ""
    : text;
const attribute = (element: Element, name: string) =>
  attributeOf(element, `data-${name}`) || attributeOf(element, name) || "";

export const createActivityMap = (page: Page, tracker: Tracker) => {
  const { host, later, signal } = page;
  let furthest = 0;
  let watching = false;
  let attempts = 60;
  let lastObjectId = "";

  const objectId = (element: Element) => {
    const marked =
      (element instanceof HTMLElement &&
        memberOf(element, "dataset").sObjectId) ||
      attribute(element, "s-object-id");
    if (marked || !tracker.useForcedLinkTracking) {
      return marked;
    }
    const action =
      element instanceof HTMLElement && memberOf(element, "onclick");
    const handler = action ? String(action) : "";
    lastObjectId = assigned(handler, "s_objectID") || lastObjectId;
    return lastObjectId;
  };
  const linkOf = (element: Element, exclusions?: string) => {
    const id = objectId(element);
    if (id) {
      return id;
    }
    const text = accept(short(textWithoutDrafts(element)), exclusions);
    if (text) {
      return text;
    }
    const label = short(labelIn(element));
    if (label) {
      return label;
    }
    return element instanceof HTMLInputElement &&
      labelled.has(element.type) &&
      !isSecret(element)
      ? short(element.value)
      : "";
  };

  const measure = () => {
    const { innerHeight, scrollY } = host;
    furthest = Math.max(furthest, scrollY + (innerHeight || 0));
  };
  const watchElement = (selector: string) => {
    const element = document.querySelector(selector);
    if (!element) {
      if (attempts > 0) {
        attempts -= 1;
        later(1000, () => watchElement(selector));
      }
      return;
    }
    furthest = element.scrollTop;
    element.addEventListener(
      "scroll",
      () => {
        furthest = Math.max(furthest, element.scrollTop + element.clientHeight);
      },
      { signal }
    );
  };

  const map: ActivityMap = enroll(page, {
    _c: "s_m",
    _d() {
      if (map.trackScrollReach && !watching) {
        watching = true;
        if (map.scrollReachSelector) {
          watchElement(map.scrollReachSelector);
        } else {
          measure();
          host.addEventListener("scroll", measure, { signal });
        }
      }
      return 0;
    },
    _g() {
      const name = textIn(tracker.pageName || tracker.pageURL);
      const element = tracker.linkObject;
      const link = accept(
        short(map.link(element, textIn(tracker.linkName))),
        map.linkExclusions
      );
      const region =
        link && accept(short(map.region(element)), map.regionExclusions);
      if (!name || !region) {
        return;
      }
      const data = tracker.contextData;
      data["a.activitymap.page"] = name.slice(0, 255);
      data["a.activitymap.link"] = link.slice(0, 128);
      data["a.activitymap.region"] = region.slice(0, 127);
      if (furthest > 0) {
        data["a.activitymap.xy"] = 10 * Math.floor(furthest / 10);
      }
      data["a.activitymap.pageIDType"] = tracker.pageName ? 1 : 0;
    },
    link: (element, name) => {
      if (name) {
        return accept(short(name), map.linkExclusions);
      }
      return isElement(element)
        ? linkOf(element, map.linkExclusions)
        : undefined;
    },
    region: (element) => {
      let parent = isElement(element) ? memberOf(element, "parentNode") : null;
      while (parent instanceof Element) {
        const id = attribute(parent, map.regionIDAttribute || "id");
        if (id) {
          return id;
        }
        if (memberOf(parent, "nodeName") === "BODY") {
          return "BODY";
        }
        parent = memberOf(parent, "parentNode");
      }
    },
    s: tracker,
  } satisfies ActivityMap);
  return map;
};
