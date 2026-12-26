import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";
import { isPassiveAttribute } from "@ownside/widget/markup";

import { canRunCode, cleanOffer, offerHead, pageNonce } from "../offers.js";
import { isFilled } from "./checks.js";
import type { Config } from "./settings.js";
import type { OfferAction, AtjsHooks } from "./types.js";

type RunScripts = (container: Element, html: string) => Promise<void>;
interface Tools {
  nonce: string | null | undefined;
  runScripts: RunScripts;
}
type Render = (
  containers: Element[],
  content: Value,
  tools: Tools
) => Promise<void> | void;

const emptyTag =
  /<(?!area|br|col|embed|hr|img|input|link|meta|param)(?<name>[\w:-]+)(?<rest>[^>]*)\/>/giu;
const parse = (html: string) => {
  // Nothing loads or runs in a document without a window.
  const inert = document.implementation.createHTMLDocument("");
  const template = inert.createElement("template");
  template.innerHTML = html.replaceAll(emptyTag, "<$<name>$<rest>></$<name>>");
  return template.content;
};
const nodesOf = (html: string, nonce: Tools["nonce"]) => {
  const content = parse(html);
  cleanOffer(content);
  for (const style of content.querySelectorAll("style")) {
    if (nonce) {
      style.setAttribute("nonce", nonce);
    }
  }
  return document.importNode(content, true);
};

const insert =
  (place: (container: Element, nodes: DocumentFragment) => void): Render =>
  async (containers, content, { nonce, runScripts }) => {
    const html = String(content);
    for (const container of containers) {
      place(container, nodesOf(html, nonce));
    }
    const [first] = containers;
    if (first) {
      await runScripts(first, html);
    }
  };
const before = insert((container, nodes) => container.before(nodes));

const plainNumbers =
  /^(?:column-count|columns|font-weight|line-height|opacity|z-index|zoom)$/u;
const dashed = (name: string) =>
  name
    .replaceAll("::", "/")
    .replaceAll(/(?<=[A-Z]+)(?=[A-Z][a-z])|(?<=[a-z\d])(?=[A-Z])/gu, "_")
    .replaceAll("_", "-")
    .toLowerCase();
const setStyles =
  (...lengths: string[]): Render =>
  (containers, content) => {
    const { priority, ...styles } = fieldsOf(content);
    const important = isFilled(priority) && lengths.length === 0;
    for (const container of containers) {
      if (container instanceof HTMLElement || container instanceof SVGElement) {
        for (const [key, value] of Object.entries(styles)) {
          const name = dashed(key);
          const text = String(value ?? "");
          const inPixels =
            lengths.includes(key) ||
            (value === Number(text) && !plainNumbers.test(name));
          const complete =
            inPixels && !text.endsWith("px") ? `${text}px` : text;
          if (important) {
            container.style.setProperty(key, text, priority);
          } else if (text) {
            // Unlike setProperty, this accepts "!important" inside a value.
            container.style.cssText += `;${name}:${complete}`;
          } else {
            container.style.removeProperty(name);
          }
        }
      }
    }
  };

const rearrange: Render = ([container], content) => {
  const { from, to } = fieldsOf(content);
  const moved = container?.children[Number(from)];
  const place = container?.children[Number(to)];
  if (!moved || !place) {
    throw new Error("Rearrange elements are missing");
  }
  if (Number(from) < Number(to)) {
    place.after(moved);
  } else {
    place.before(moved);
  }
};
const setAttributes: Render = (containers, content) => {
  for (const [name, value] of Object.entries(fieldsOf(content))) {
    if (isPassiveAttribute(name, String(value))) {
      for (const container of containers) {
        container.setAttribute(name, String(value));
      }
    }
  }
};

/** Leave elements alone that would run what they receive. */
const guarded =
  (render: Render): Render =>
  (containers, ...rest) =>
    render(
      containers.filter((container) => !canRunCode(container)),
      ...rest
    );
const renderers = new Map<string, Render>([
  [
    "appendHtml",
    guarded(insert((container, nodes) => container.append(nodes))),
  ],
  ["customCode", before],
  ["insertAfter", insert((container, nodes) => container.after(nodes))],
  ["insertBefore", before],
  ["move", setStyles("left", "top")],
  [
    "prependHtml",
    guarded(insert((container, nodes) => container.prepend(nodes))),
  ],
  ["rearrange", rearrange],
  [
    "remove",
    (containers) => {
      for (const container of containers) {
        container.remove();
      }
    },
  ],
  ["replaceHtml", insert((container, nodes) => container.replaceWith(nodes))],
  ["resize", setStyles("width", "height")],
  ["setAttribute", guarded(setAttributes)],
  [
    "setHtml",
    guarded(insert((container, nodes) => container.replaceChildren(nodes))),
  ],
  [
    "setImageSource",
    guarded((containers, content, tools) =>
      setAttributes(containers, { src: content }, tools)
    ),
  ],
  ["setStyle", setStyles()],
  [
    "setText",
    guarded((containers, content) => {
      for (const container of containers) {
        container.textContent = String(content);
      }
    }),
  ],
]);

/** Apply one change to elements that exist. Scripts go to the page's own hook. */
export const createActionRunner = (
  { onOfferScript }: AtjsHooks,
  settings: () => Config,
  signal: AbortSignal
) => {
  const runScripts: RunScripts = async (container, html) => {
    const nonce = settings().cspScriptNonce;
    const pending = cleanOffer(parse(html)).values();
    // The scripts of an offer can depend on each other.
    const runNext = async (): Promise<void> => {
      const { done, value } = pending.next();
      if (!done && !signal.aborted) {
        await onOfferScript?.({ ...value, container, ...(nonce && { nonce }) });
        await runNext();
      }
    };
    await runNext();
  };
  return async (action: OfferAction, containers: Element[]) => {
    const { cspStyleNonce } = settings();
    const { content, type = "" } = action;
    const tools = { nonce: cspStyleNonce ?? pageNonce(), runScripts };
    const inHead =
      isFilled(content) &&
      containers.some(({ localName }) => localName === "head");
    // Only scripts, links and styles make sense in the head of a page.
    await (inHead
      ? renderers.get("appendHtml")?.(containers, offerHead(content), tools)
      : renderers.get(type)?.(containers, content, tools));
  };
};
export type RunAction = ReturnType<typeof createActionRunner>;
