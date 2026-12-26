import { fieldsOf, isFields, isText, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { safeLink } from "@ownside/widget/urls";

import { isPropositionEvent } from "./interactions.js";
import type { PropositionEvent } from "./interactions.js";
import { cleanOffer, pageNonce } from "./offers.js";
import type { ScriptPart } from "./offers.js";
import type { Runtime } from "./runtime.js";

const ids = {
  container: "alloy-messaging-container",
  frame: "alloy-content-iframe",
  overlay: "alloy-overlay-container",
};

/** Go to an address, or replace the current page with it. */
export const navigate = (url: string, keepHistory: boolean) => {
  if (!safeLink(url)) {
    throw new Error(`Refused to open ${url}`);
  }
  if (keepHistory) {
    location.assign(url);
  } else {
    location.replace(url);
  }
};

const dismiss = () => {
  for (const id of [ids.container, ids.overlay]) {
    document.querySelector(`#${id}`)?.remove();
  }
};

type Report = (events: PropositionEvent[], action: Fields) => void;

const isMessageLink = (address: string) => address.startsWith("adbinapp://");
const safelyDecoded = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
};
/** Links in a message carry their meaning in a private address scheme. */
const readLink = (anchor: HTMLAnchorElement) => {
  const { href } = anchor;
  if (!isMessageLink(href)) {
    return { link: "", report: {} };
  }
  const [address = "", search = ""] = href.split("?");
  const query = new URLSearchParams(search);
  const link = safelyDecoded(query.getAll("link").at(-1) ?? "");
  return {
    action: address.split("://")[1],
    link,
    report: {
      id: query.getAll("interaction").at(-1) ?? "",
      label: anchor.textContent,
      link,
      uuid: anchor.dataset["uuid"] ?? "",
    },
  };
};
const onClick = (report: Report) => (event: MouseEvent) => {
  event.preventDefault();
  event.stopImmediatePropagation();
  // SAFETY: The browser targets clicks in a document at its elements.
  const target = event.target as Element | null;
  const anchor = target?.closest("a");
  if (!anchor) {
    return;
  }
  const { action = "", link, report: details } = readLink(anchor);
  const events: PropositionEvent[] = ["interact"];
  if (isPropositionEvent(action) && action !== "interact") {
    events.push(action);
  }
  report(events, details);
  if (action === "dismiss") {
    dismiss();
  }
  if (link) {
    navigate(link, true);
  }
};

const percent = (value: Fields[string], preset: string) =>
  value ? `${String(value)}%` : preset;
const messageStyle = (settings: Fields): Fields => {
  const {
    backdropColor,
    cornerRadius,
    height,
    horizontalAlign,
    horizontalInset,
    verticalAlign,
    verticalInset,
  } = settings;
  const centered = horizontalAlign === "center";
  const sides: Fields = {};
  if (horizontalAlign === "left" || horizontalAlign === "right") {
    sides[horizontalAlign] = percent(horizontalInset, "0");
  } else if (centered) {
    Object.assign(sides, { left: "50%", transform: "translateX(-50%)" });
  }
  if (verticalAlign === "top") {
    sides["top"] = percent(verticalInset, "0");
  } else if (verticalAlign === "bottom") {
    sides["bottom"] = percent(verticalInset, "0");
    sides["position"] = "fixed";
  } else if (verticalAlign === "center") {
    Object.assign(sides, {
      alignItems: "center",
      display: "flex",
      justifyContent: "center",
      top: "50%",
      transform: `${centered ? "translateX(-50%) " : ""}translateY(-50%)`,
    });
  }
  return {
    backgroundColor: backdropColor || "rgba(0, 0, 0, 0.5)",
    border: "none",
    borderRadius: cornerRadius ? `${String(cornerRadius)}px` : "0px",
    height: height ? `${String(height)}vh` : "100%",
    overflow: "hidden",
    position: settings["uiTakeover"] ? "fixed" : "relative",
    width: percent(settings["width"], "100%"),
    ...sides,
  };
};
/** Derive a web layout from the settings that phone apps use. */
const layoutFrom = (settings: Fields): Fields => ({
  [ids.container]: { style: messageStyle(settings) },
  [ids.frame]: {
    params: { parentElement: `#${ids.container}` },
    style: { border: "none", height: "100%", width: "100%" },
  },
  [ids.overlay]: {
    params: { enabled: settings["uiTakeover"] === true },
    style: {
      background: "transparent",
      backgroundColor: settings["backdropColor"] || "#FFFFFF",
      height: "100%",
      left: "0",
      opacity: settings["backdropOpacity"] || 0.5,
      position: "fixed",
      top: "0",
      width: "100%",
    },
  },
});

const place = (element: HTMLElement, layout: Fields) => {
  const {
    enabled = true,
    insertionMethod,
    parentElement,
  } = fieldsOf(layout["params"]);
  Object.assign(element.style, fieldsOf(layout["style"]));
  const parent = document.querySelector(textOf(parentElement) ?? "body");
  if (!enabled || !parent) {
    return;
  }
  switch (insertionMethod) {
    case "after":
    case "before":
    case "prepend": {
      parent[insertionMethod](element);
      break;
    }
    case "append":
    case "appendChild":
    case undefined: {
      parent.append(element);
      break;
    }
    default: {
      throw new Error(`Unknown insertion method ${String(insertionMethod)}`);
    }
  }
};

const readDocument = (html: string) => {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const scripts = cleanOffer(parsed, isMessageLink);
  const nonce = pageNonce();
  for (const style of parsed.querySelectorAll("style")) {
    if (nonce) {
      style.setAttribute("nonce", nonce);
    }
  }
  return { html: parsed.documentElement.outerHTML, scripts };
};

const missing = (record: Fields, names: string[]) =>
  names.find((name) => !Object.hasOwn(record, name));
const problemOf = (data: Fields) => {
  const member = missing(data, ["content", "contentType"]);
  if (member) {
    return `Invalid in-app message data: missing property '${member}'.`;
  }
  const inner =
    data["contentType"] === "application/json"
      ? missing(fieldsOf(data["content"]), [
          "mobileParameters",
          "webParameters",
          "html",
        ])
      : undefined;
  return (
    inner && `Invalid in-app message data.content: missing property '${inner}'.`
  );
};
/** Why a message cannot be shown, if there is a reason. */
export const messageProblem = (data: Fields | undefined) => {
  if (!data) {
    return "Invalid in-app message data: undefined.";
  }
  return (data["type"] ?? "defaultContent") === "defaultContent"
    ? problemOf(data)
    : "Invalid in-app message data: unknown type.";
};

/** Show messages over the page, one at a time. */
export const createMessages = ({ background, page, signal }: Runtime) => {
  let address: string | undefined;
  const release = () => {
    if (address) {
      URL.revokeObjectURL(address);
      address = undefined;
    }
  };
  signal.addEventListener("abort", () => {
    if (address) {
      dismiss();
      release();
    }
  });
  const runScripts = async (frame: Document, scripts: ScriptPart[]) => {
    for (const script of scripts) {
      if (signal.aborted) {
        return;
      }
      // oxlint-disable-next-line no-await-in-loop -- Scripts run in the order of the message.
      await page.onOfferScript?.({ ...script, container: frame });
    }
  };
  return (data: Fields, report: Report) => {
    if (signal.aborted) {
      return;
    }
    dismiss();
    release();
    const { content, contentType, mobileParameters, webParameters } = data;
    if (contentType !== "text/html" || !isText(content)) {
      return;
    }
    const given = fieldsOf(webParameters);
    let layout: Fields | undefined;
    if (given[ids.container] && given[ids.overlay]) {
      layout = given;
    } else if (isFields(mobileParameters)) {
      layout = layoutFrom(mobileParameters);
    }
    if (!layout) {
      return;
    }
    const { html, scripts } = readDocument(content);
    address = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const frame = document.createElement("iframe");
    frame.src = address;
    frame.addEventListener("load", () => {
      const inner = frame.contentDocument;
      if (inner) {
        inner.addEventListener("click", onClick(report));
        background("message rendering", () => runScripts(inner, scripts));
      }
    });
    const elements = [
      [ids.overlay, document.createElement("div")],
      [ids.container, document.createElement("div")],
      [ids.frame, frame],
    ] as const;
    for (const [id, element] of elements) {
      element.id = id;
      place(element, fieldsOf(layout[id]));
    }
  };
};
export type ShowMessage = ReturnType<typeof createMessages>;
