import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import type { AdobeHost } from "./page.js";
import type { TrackerCookies } from "./tracker-cookies.js";
import { nestedQuery } from "./tracker-query.js";
import { escapeText, isString, unescapeText } from "./tracker-text.js";
import { isElement, namesIn, textIn } from "./tracker-types.js";
import type { Member, Tracker } from "./tracker-types.js";

const activityCookie = "s_sq";
const localAddress = /^(?:#|about:|opera:|javascript:)/iu;
export const isAddress = (address: string) => !localAddress.test(address);

const member = (
  element: Element,
  name: "href" | "innerText" | "protocol" | "src" | "value"
) => {
  // SAFETY: Elements without this property give undefined, which is handled here.
  const value = (element as Element & Partial<Record<typeof name, string>>)[
    name
  ];
  return value ? String(value) : "";
};
const kindOf = (element: Element) => {
  const tag = String(memberOf(element, "tagName")).toUpperCase();
  if (tag === "SHAPE") {
    return "";
  }
  // SAFETY: Only inputs and buttons are asked for their type.
  const { type } = element as HTMLInputElement;
  return (tag === "INPUT" || tag === "BUTTON") && type
    ? type.toUpperCase()
    : tag;
};
/** SVG links and forms with a field called "href" give an object, which does not count. */
export const addressOf = (element: Element) => {
  // SAFETY: Elements without an address give undefined.
  const { href } = element as Element & {
    href?: string | Element | SVGAnimatedString;
  };
  return isString(href) ? href : "";
};
const handlerOf = (element: Element) => {
  // SAFETY: Elements without a handler give null or undefined.
  const onclick = memberOf(element as HTMLElement, "onclick");
  return onclick ? String(onclick) : "";
};

interface Identity {
  id: string;
  type: number;
}
const identity = (id: string, type: number) =>
  id ? { id: id.slice(0, 100), type } : undefined;
const identify = (element: Element): Identity | undefined => {
  const kind = kindOf(element);
  const address = addressOf(element);
  const handler = handlerOf(element);
  if (!kind) {
    return;
  }
  const runsScript = member(element, "protocol")
    .toLowerCase()
    .includes("javascript");
  if (
    address &&
    (kind === "A" || kind === "AREA") &&
    !(handler && runsScript)
  ) {
    return identity(address, 0);
  }
  if (handler) {
    return identity(handler.replaceAll(/[\r\n\t ]/gu, ""), 2);
  }
  if (kind === "INPUT" || kind === "SUBMIT") {
    return identity(
      member(element, "value") ||
        member(element, "innerText") ||
        (element.textContent ?? ""),
      3
    );
  }
  return kind === "IMAGE" ? identity(member(element, "src"), 0) : undefined;
};
const tracksItself = (element: Element) =>
  /\.(?:tl|trackLink)\(/u.test(handlerOf(element));

const closestLink = (start: Element) => {
  let element: Element | null = start;
  while (element && kindOf(element) !== "BODY") {
    const known = identify(element);
    if (known) {
      return { element, identity: known };
    }
    element = memberOf(element, "parentElement");
  }
};

const linkType = (tracker: Tracker, address: string) => {
  const lower = address.toLowerCase();
  const path = lower.replace(/[?#].*$/su, "");
  const files = textIn(tracker.linkDownloadFileTypes).toLowerCase();
  if (
    tracker.trackDownloadLinks &&
    namesIn(files).some((type) => type && path.endsWith(`.${type}`))
  ) {
    return "d";
  }
  if (!tracker.trackExternalLinks || !isAddress(address)) {
    return "";
  }
  tracker.linkInternalFilters ||= location.hostname;
  const external = textIn(tracker.linkExternalFilters);
  const filters = namesIn(
    (external || textIn(tracker.linkInternalFilters)).toLowerCase()
  );
  const matches = filters.some((filter) => filter && lower.includes(filter));
  return matches === Boolean(external) ? "e" : "";
};

export const createLinks = (
  host: AdobeHost,
  tracker: Tracker,
  cookies: TrackerCookies
) => {
  let activity = "";
  let explicit = true;

  const inSession = () => Boolean(tracker.useLinkTrackSessionStorage);
  const readActivity = () => {
    try {
      return inSession()
        ? (host.sessionStorage.getItem(activityCookie) ?? "")
        : cookies.read(activityCookie);
    } catch {
      return "";
    }
  };
  const writeActivity = (text: string) => {
    if (!inSession()) {
      cookies.write(activityCookie, text);
      return;
    }
    try {
      host.sessionStorage.setItem(activityCookie, text);
    } catch {
      // The click is not reported when the browser blocks storage.
    }
  };

  /** Move Activity Map data out of the request and into the stored click. */
  const takeActivity = () => {
    const taken: Fields = {};
    for (const [key, value] of Object.entries(tracker.contextData ?? {})) {
      if (key.startsWith("a.activitymap.")) {
        taken[key] = value;
        tracker.contextData[key] = "";
      }
    }
    activity = nestedQuery(taken, { name: "c" }) + activity;
  };

  const exchange = (sending: boolean) => {
    const accounts = namesIn(tracker.account);
    const stored = new Map(
      (readActivity() || undefined)?.split("&").map((pair) => {
        const [owners = "", data = ""] = pair.split("=");
        return [unescapeText(data), namesIn(unescapeText(owners))];
      })
    );
    takeActivity();
    if (!sending && !activity) {
      return;
    }
    const merging = sending && !activity;
    let changed = !sending;
    for (const [data, owners] of stored) {
      const separator = data.startsWith("&") ? "" : "&";
      if (merging && owners.join(",") === tracker.account) {
        activity += separator + data;
        stored.set(data, []);
        changed = true;
        continue;
      }
      const shared = owners.filter((owner) => accounts.includes(owner));
      if (shared.length) {
        if (merging) {
          activity += shared
            .map((owner) => `&u=${escapeText(owner)}${separator}${data}&u=0`)
            .join("");
        }
        stored.set(
          data,
          owners.filter((owner) => !accounts.includes(owner))
        );
        changed = true;
      }
    }
    if (changed) {
      const kept = [...stored]
        .filter(([, owners]) => owners.length)
        .map(([data, owners]) => [owners.join(","), data] as const);
      const entries =
        !sending && activity
          ? [[accounts.join(","), activity] as const, ...kept.slice(0, 1)]
          : kept.slice(0, 2);
      writeActivity(
        entries
          .map(([owners, data]) => `${escapeText(owners)}=${escapeText(data)}`)
          .join("&")
      );
    }
  };

  /** The older ClickMap data: page, object, type and position. */
  const clickMap = (found: ReturnType<typeof closestLink>) => {
    const page = textIn(tracker.pageName || tracker.pageURL);
    if (!found || !page) {
      return "";
    }
    const named = textIn(host.s_objectID);
    const id = named || found.identity.id;
    const type = named ? 1 : found.identity.type;
    return [
      `&pid=${escapeText(page.slice(0, 255))}`,
      tracker.pageName ? "&pidt=1" : "",
      `&oid=${escapeText(id.slice(0, 100))}`,
      type ? `&oidt=${type}` : "",
      `&ot=${kindOf(found.element)}`,
      named ? "&oi=1" : "",
    ].join("");
  };

  return {
    get activity() {
      return activity;
    },
    /** Decide whether a request is due, and write the link into it. */
    describe() {
      const { linkName, linkType: type, linkURL } = tracker;
      if (type && (linkURL || linkName)) {
        const short = textIn(type).toLowerCase();
        tracker.pe = `lnk_${short === "d" || short === "e" ? short : "o"}`;
        const write = (value: Member) => {
          const text = textIn(value);
          return escapeText(
            tracker.decodeLinkParameters ? unescapeText(text) : text
          );
        };
        tracker.pev1 = write(linkURL);
        tracker.pev2 = write(linkName);
        explicit = true;
      }
      const sending = explicit && !tracker.abort;
      exchange(sending);
      return sending;
    },
    reset() {
      activity = "";
    },
    /** Find the link of a click or a trackLink() call. */
    resolve() {
      const { clickObject, linkObject } = tracker;
      const target = linkObject || clickObject;
      explicit = Boolean(linkObject) || !clickObject;
      activity = "";
      let found = isElement(target) ? closestLink(target) : undefined;
      if (found && !linkObject && tracksItself(found.element)) {
        found = undefined;
      }
      let address = textIn(tracker.linkURL);
      if (!address && found) {
        address = addressOf(found.element);
      }
      if (!tracker.linkLeaveQueryString) {
        address = address.replace(/\?.*$/su, "");
      }
      tracker.linkType ||= address && linkType(tracker, address);
      tracker.linkURL = address;
      tracker.linkObject = found?.element ?? 0;
      if (tracker.trackClickMap || tracker.trackInlineStats) {
        activity = clickMap(found);
      }
    },
  };
};
export type TrackerLinks = ReturnType<typeof createLinks>;
