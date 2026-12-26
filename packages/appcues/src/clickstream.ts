import { every } from "@ownside/core/client";
import { isFormToken, memberOf } from "@ownside/core/forms";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { pathTo } from "./element-path.js";
import {
  attributeOf,
  drawnText,
  isMatch,
  parentElementOf,
  parentNodeOf,
  rootOf,
  tagOf,
} from "./elements.js";
import type { ActivityEvent } from "./events.js";
import { activity } from "./events.js";
import type { Hub } from "./hub.js";
import { hostOf } from "./locate.js";
import { isPress } from "./nodes.js";
import { redact } from "./redact.js";
import { release } from "./settings.js";
import type { Transport } from "./transport.js";

const longest = 500;
const longestId = 100;
const flushEvery = 30_000;
const fields = new Set(["INPUT", "SELECT", "TEXTAREA"]);
/** The browser sends a click for these when a key is pressed. */
const pressed = new Set(["A", "BUTTON", "INPUT", "SELECT"]);
const described = [
  "href",
  "src",
  "alt",
  "title",
  "type",
  "name",
  "placeholder",
  "id",
];

const limited = (text: string) =>
  text.slice(0, longest).replace(/[\uD800-\uDBFF]$/u, "");
const limitedAddress = (address: string) => {
  if (/^\s*data:/iu.test(address)) {
    const [type] = address.slice(0, 128).split(",");
    return address.slice(0, 128).includes(",")
      ? `${type},[truncated]`
      : "data:[truncated]";
  }
  return address.length > longest ? `${limited(address)}[truncated]` : address;
};
const limitedList = (names: string[]) => {
  let length = 0;
  return names.filter((name) => {
    length += name.length + 1;
    return length <= longest;
  });
};
const fullPath = (element: Element) => {
  const steps: string[] = [];
  for (let item: Element | null = element; item; item = parentElementOf(item)) {
    const tag = tagOf(item);
    const id = attributeOf(item, "id") ?? "";
    if (id && id.length <= longestId) {
      steps.unshift(`${tag}#${id}`);
      break;
    }
    const parent = parentNodeOf(item);
    // SAFETY: Of the nodes, only elements, documents and fragments have children.
    const holder = parent as ParentNode | null;
    const around = holder ? memberOf(holder, "children") : [item];
    const same = [...around].filter((other) => tagOf(other) === tag);
    const position = same.indexOf(item) + 1;
    steps.unshift(
      position > 1 || memberOf(item, "nextElementSibling")
        ? `${tag}:nth-of-type(${position})`
        : tag
    );
  }
  return steps.join(" > ");
};

const describe = (element: Element): Fields => {
  const type = attributeOf(element, "type") ?? "";
  const tag = tagOf(element);
  const tagName = memberOf(element, "tagName");
  const isButton =
    tag === "button" ||
    (tag === "input" && ["button", "submit"].includes(type));
  const classes = limitedList([...memberOf(element, "classList")]);
  const result: Fields = { path: fullPath(element), tagName };
  if (classes.length > 0) {
    result.class = classes;
  }
  for (const name of described) {
    const value = attributeOf(element, name);
    if (value) {
      result[name] = ["href", "src"].includes(name)
        ? limitedAddress(value)
        : limited(value);
    }
  }
  const value = "value" in element ? textOf(String(element.value)) : undefined;
  const isToken = isFormToken({
    id: attributeOf(element, "id") ?? "",
    name: attributeOf(element, "name") ?? "",
    type,
  });
  if (isButton && value && !isToken) {
    result.value = limited(value);
  }
  if ("selectedIndex" in element) {
    result.selectedIndex = Number(element.selectedIndex);
  }
  if (isButton || !fields.has(tagName)) {
    const text = drawnText(element);
    if (text.trim()) {
      result.text = limited(text.trim());
    }
  }
  return result;
};

/** Record clicks and changed fields inside the chosen part of the page. */
export const startClickstream = (
  hub: Hub,
  transport: Transport,
  within: string
) => {
  const { signal, site } = hub;
  if (site.flags.clickstreamEnabled !== true) {
    return;
  }
  let waiting: ActivityEvent[] = [];
  const isInside = (element: Element) => {
    for (
      let item: Element | null = element;
      item;
      item = parentElementOf(item) ?? hostOf(rootOf(item))
    ) {
      if (isMatch(item, within)) {
        return true;
      }
    }
    return false;
  };
  const record = (event: Event, interaction: "click" | "input-change") => {
    // SAFETY: These events come from the elements of a page.
    const used = event.composedPath()[0] as Element | undefined;
    // What fills a slot is described, not the slot.
    const element =
      used && tagOf(used) === "slot" ? parentElementOf(used) : used;
    if (!element || !isInside(element)) {
      return;
    }
    if (
      interaction === "input-change" &&
      !fields.has(memberOf(element, "tagName"))
    ) {
      return;
    }
    const attributes = redact({
      interaction,
      selector: pathTo(element),
      ...describe(element),
    });
    const context = { sdk_version: release, url: location.href };
    waiting.push({
      ...activity("appcues:clickstream", {
        ...attributes,
        sessionId: hub.sessionId(),
      }),
      context,
    });
  };
  let sending = false;
  let isWanted = false;
  /** Send what is waiting. What comes meanwhile goes with the next message. */
  const flush = async () => {
    isWanted = true;
    if (sending) {
      return;
    }
    sending = true;
    while (isWanted) {
      isWanted = false;
      const batch = waiting;
      waiting = [];
      if (batch.length > 0) {
        // oxlint-disable-next-line no-await-in-loop -- One message leaves at a time.
        await transport.record(batch);
      }
    }
    sending = false;
  };
  const options = { capture: true, signal };
  document.addEventListener(
    "click",
    (event) => record(event, "click"),
    options
  );
  document.addEventListener(
    "keyup",
    (event) => {
      const { target } = event;
      const isNative =
        target !== null &&
        "tagName" in target &&
        pressed.has(String(target.tagName));
      if (isPress(event) && !isNative) {
        record(event, "click");
      }
    },
    options
  );
  document.addEventListener(
    "change",
    (event) => record(event, "input-change"),
    options
  );
  every(signal, flushEvery, flush);
  window.addEventListener("beforeunload", flush, { signal });
};
