import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, isFields, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";

import type { Privacy } from "./privacy.js";
import { takePicture } from "./surveys/picture.js";

const panelId = "_hj_hm-retaker";
const originKey = "_hjRetakerOriginalTarget";
const modeKey = "_hjRetakerMode";
const textsKey = "_hjRetakerStrings";

const styles = `
.panel{position:fixed;z-index:var(--ownside-layer);bottom:24px;right:24px;display:grid;gap:12px;box-sizing:border-box;width:min(340px,calc(100vw - 32px));padding:20px;color:var(--ownside-text);font:14px/1.45 var(--ownside-font)}
.panel h1{margin:0;font-size:1.1em}
.panel ol{display:grid;gap:6px;margin:0;padding-inline-start:20px}
`;

const usesMetaKey = () => navigator.userAgent.includes("Mac");
const shortcut = () => `${usesMetaKey() ? "⌘" : "Ctrl"} + K`;

interface PanelTexts {
  action: string;
  steps: string[];
  title: string;
}
const defaults: PanelTexts = {
  action: "Take screenshot",
  steps: [
    "Scroll through the page until everything has loaded",
    "Take the screenshot when the page looks right",
  ],
  title: "Replace the screenshot",
};
const modes = new Map<string | undefined, PanelTexts>([
  [
    "cookiesBanners",
    {
      ...defaults,
      steps: [
        "Scroll through the page until everything has loaded",
        "Close banners and windows that cover the page",
        "Take the screenshot when the page looks right",
      ],
    },
  ],
  [
    "dynamicElements",
    {
      ...defaults,
      steps: [
        "Open the menu or window that the heatmap should show",
        "Press $shortcutDescription to take the screenshot",
      ],
      title: "Show clicks on menus and windows",
    },
  ],
]);
/** Hotjar can send its own texts, for example in the language of the account. */
const readTexts = (): PanelTexts & { isDynamic: boolean } => {
  const mode = readStorage("sessionStorage", modeKey) ?? undefined;
  const { action, steps, title } = modes.get(mode) ?? defaults;
  const own = parseFields(readStorage("sessionStorage", textsKey)) ?? {};
  return {
    action: textOf(own.action) ?? action,
    isDynamic: mode === "dynamicElements",
    steps: steps.map((step, index) =>
      (textOf(own[`item${index + 1}`]) ?? step).replace(
        "$shortcutDescription",
        shortcut
      )
    ),
    title: textOf(own.title) ?? title,
  };
};

const originOf = (address: string) =>
  URL.canParse(address) ? new URL(address).origin : "";
/** Leave out the first label, so www.example.com and shop.example.com match. */
const parentDomain = (origin: string) => {
  const host = URL.canParse(origin) ? new URL(origin).host : "";
  const labels = host.split(".");
  return labels.length > 2 ? labels.slice(1).join(".") : host;
};
/** Hotjar opens the page itself, or the page belongs to a site that Hotjar opened. */
const isOpenedBy = (insights: string) => {
  const referrer = originOf(document.referrer);
  return (
    referrer === insights ||
    readStorage("sessionStorage", originKey) === location.origin ||
    referrer === location.origin ||
    parentDomain(referrer) === parentDomain(location.origin)
  );
};

/** Make the copy independent of the address and the scripts of the page. */
const prepare = (html: string) => {
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const link of page.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet"]'
  )) {
    link.setAttribute("href", link.href);
  }
  const base = page.querySelector("base");
  if (base) {
    const address = base.getAttribute("href") ?? "";
    if (!/^https?/u.test(address)) {
      base.setAttribute(
        "href",
        `${location.origin}${address.startsWith("/") ? "" : "/"}${address}`
      );
    }
  } else {
    const added = page.createElement("base");
    added.setAttribute("href", location.origin);
    page.head.prepend(added);
  }
  const lazy = ["decoding", "loading", "data-lazy"];
  for (const node of page.querySelectorAll(
    lazy.map((name) => `[${name}]`).join(",")
  )) {
    for (const name of lazy) {
      node.removeAttribute(name);
    }
  }
  return page.documentElement.outerHTML;
};

const openPanel = (
  signal: AbortSignal,
  capture: (trigger: "button" | "shortcut") => void
) => {
  const { action, isDynamic, steps, title } = readTexts();
  const host = createHost({ id: panelId, styles });
  const button = element(
    "button",
    { class: "primary", type: "button" },
    isDynamic ? `${action} (${shortcut()})` : action
  );
  button.addEventListener("click", () => capture("button"));
  host.root.append(
    element(
      "section",
      { "aria-labelledby": "title", class: "panel surface" },
      element("h1", { id: "title" }, title),
      element("ol", {}, ...steps.map((step) => element("li", {}, step))),
      button
    )
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "k" &&
        (usesMetaKey() ? event.metaKey : event.ctrlKey)
      ) {
        event.preventDefault();
        capture("shortcut");
      }
    },
    { signal }
  );
  signal.addEventListener("abort", host.dispose, { once: true });
};

/**
 * Let a Hotjar user replace the screenshot behind a heatmap. This only runs in a window
 * that Hotjar opened, and it only sends the masked page to Hotjar's own window.
 */
export const watchRetaker = (
  signal: AbortSignal,
  insightsHost: string,
  privacy: Privacy
) => {
  const insights = `https://${insightsHost}`;
  const opener: Window | null = window.opener;
  if (!opener || !isOpenedBy(insights)) {
    return;
  }
  const post = (message: Fields) => opener.postMessage(message, insights);
  const announce = () => {
    if (!document.querySelector(`#${panelId}`)) {
      post({ origin: location.origin, type: "retaker_ready" });
    }
  };
  const capture = (trigger: "button" | "shortcut") => {
    let html: string | undefined;
    try {
      html = prepare(takePicture(privacy, insightsHost, `#${panelId}`));
    } catch {
      // Tell Hotjar, so that its window does not keep waiting.
    }
    post(
      html
        ? { payload: { html, trigger }, type: "retaker_send_html" }
        : { type: "retaker_html_error" }
    );
  };
  window.addEventListener(
    "message",
    ({ data, origin }: MessageEvent<Fields | string | null>) => {
      if (
        origin !== insights ||
        !isFields(data) ||
        data.type !== "retaker_start" ||
        document.querySelector(`#${panelId}`)
      ) {
        return;
      }
      writeStorage("sessionStorage", originKey, location.origin);
      writeStorage("sessionStorage", modeKey, String(data.mode));
      writeStorage(
        "sessionStorage",
        textsKey,
        JSON.stringify(fieldsOf(data.strings))
      );
      openPanel(signal, capture);
    },
    { signal }
  );
  announce();
  window.addEventListener("popstate", announce, { signal });
  window.addEventListener("hashchange", announce, { signal });
};
