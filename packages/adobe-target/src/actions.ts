import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { isPassiveAttribute } from "@ownside/widget/markup";

import { canRunCode, pageNonce, readOffer } from "./offers.js";
import type { ScriptPart } from "./offers.js";
import type { Runtime } from "./runtime.js";
import { whenSelected } from "./selectors.js";

export type Decorate = (node: Node) => void;
/** Remembers what a single-page view already contains. */
export interface RenderStatus {
  done: (container: Element) => void;
  wanted: (container: Element) => boolean;
}
type RunScripts = (container: Element, scripts: ScriptPart[]) => Promise<void>;
type Render = (
  container: Element,
  content: Value,
  decorate: Decorate,
  runScripts: RunScripts
) => Promise<void> | void;
interface Action {
  /** Repeat the action when a view renders again. */
  repeat: boolean;
  render: Render;
}

const append: Render = async (container, content, decorate, runScripts) => {
  const { nodes, scripts } = readOffer(String(content));
  container.append(...nodes);
  decorate(container);
  await runScripts(container, scripts);
};
const prepend: Render = async (container, content, decorate, runScripts) => {
  const { nodes, scripts } = readOffer(String(content));
  for (const node of nodes.toReversed()) {
    decorate(node);
    const first = container.firstElementChild;
    if (first) {
      first.before(node);
    } else {
      container.append(node);
    }
  }
  await runScripts(container, scripts);
};
const before: Render = async (container, content, decorate, runScripts) => {
  const { nodes, scripts } = readOffer(String(content));
  for (const node of nodes) {
    decorate(node);
    container.before(node);
  }
  await runScripts(container, scripts);
};
const after: Render = async (container, content, decorate, runScripts) => {
  const { nodes, scripts } = readOffer(String(content));
  let previous: ChildNode = container;
  for (const node of nodes) {
    decorate(node);
    const next =
      previous instanceof Element || previous instanceof CharacterData
        ? previous.nextElementSibling
        : null;
    previous.parentNode?.insertBefore(node, next);
    previous = node;
  }
  await runScripts(container, scripts);
};

const styleWith =
  (...lengths: string[]): Render =>
  (container, content, decorate) => {
    const { priority, ...styles } = fieldsOf(content);
    if (container instanceof HTMLElement || container instanceof SVGElement) {
      for (const [name, value] of Object.entries(styles)) {
        const text = String(value);
        const complete =
          lengths.includes(name) && !text.endsWith("px") ? `${text}px` : text;
        const suffix = priority ? ` !${String(priority)}` : "";
        container.style.cssText += `;${name}:${complete}${suffix};`;
      }
    }
    decorate(container);
  };
const rearrange: Render = (container, content, decorate) => {
  const { from, to } = fieldsOf(content);
  const moved = container.children[Number(from)];
  const place = container.children[Number(to)];
  if (!moved || !place) {
    return;
  }
  if (Number(from) < Number(to)) {
    place.after(moved);
  } else {
    place.before(moved);
  }
  decorate(place);
  decorate(moved);
};
const setAttributes: Render = (container, content, decorate) => {
  for (const [name, value] of Object.entries(fieldsOf(content))) {
    if (isPassiveAttribute(name, String(value))) {
      container.setAttribute(name, String(value));
    }
  }
  decorate(container);
};
const setImage: Render = (container, content, decorate) => {
  const address = String(content);
  if (
    container instanceof HTMLImageElement &&
    isPassiveAttribute("src", address)
  ) {
    decorate(container);
    container.src = address;
  }
};

/** Leave elements alone that would run what they receive. */
const guarded =
  (render: Render): Render =>
  (container, ...rest) =>
    canRunCode(container) ? undefined : render(container, ...rest);
const once = (render: Render): Action => ({ render, repeat: false });
const always = (render: Render): Action => ({ render, repeat: true });
export const actions: ReadonlyMap<string, Action> = new Map([
  ["appendHtml", once(guarded(append))],
  [
    "collectInteractions",
    always((container, _content, decorate) => decorate(container)),
  ],
  ["customCode", once(guarded(prepend))],
  ["insertAfter", once(after)],
  ["insertBefore", once(before)],
  ["move", always(styleWith("left", "top"))],
  ["prependHtml", once(guarded(prepend))],
  ["rearrange", once(rearrange)],
  ["remove", always((container) => container.remove())],
  [
    "replaceHtml",
    always(async (container, ...rest) => {
      await before(container, ...rest);
      container.remove();
    }),
  ],
  ["resize", always(styleWith("width", "height"))],
  ["setAttribute", always(guarded(setAttributes))],
  [
    "setHtml",
    always(
      guarded(async (container, ...rest) => {
        container.replaceChildren();
        await append(container, ...rest);
      })
    ),
  ],
  ["setImageSource", always(setImage)],
  ["setStyle", always(styleWith())],
  [
    "setText",
    always(
      guarded((container, content, decorate) => {
        decorate(container);
        container.textContent = String(content);
      })
    ),
  ],
]);

const containersId = "alloy-prehiding";
const styleElement = (css: string) => {
  const style = document.createElement("style");
  const nonce = pageNonce();
  if (nonce) {
    style.setAttribute("nonce", nonce);
  }
  style.textContent = css;
  return style;
};
/** Hide content that is about to change, so that visitors do not see it flicker. */
export const createHiding = ({ logger, signal }: Runtime) => {
  const styles = new Map<string, HTMLStyleElement>();
  const show = (selector: string) => {
    styles.get(selector)?.remove();
    styles.delete(selector);
  };
  signal.addEventListener("abort", () => {
    for (const selector of styles.keys()) {
      show(selector);
    }
    // No answer arrives any more, so the content would stay hidden.
    document.querySelector(`#${containersId}`)?.remove();
  });
  const report = (status: string, message: string) =>
    logger.report("onContentHiding", { data: { status }, message });
  return {
    hide(selector: string) {
      if (!styles.has(selector) && !signal.aborted) {
        const style = styleElement(`${selector} { visibility: hidden }`);
        document.head.append(style);
        styles.set(selector, style);
      }
    },
    hideContainers(css: string | undefined) {
      if (
        !css ||
        signal.aborted ||
        document.querySelector(`#${containersId}`)
      ) {
        return;
      }
      const style = styleElement(css);
      style.id = containersId;
      report("hide-containers", "Prehiding style applied to hide containers.");
      if (!signal.aborted) {
        document.head.append(style);
      }
    },
    show,
    /** Also removes the style that the page's own snippet added. */
    showContainers() {
      const style = document.querySelector(`#${containersId}`);
      if (style) {
        report(
          "show-containers",
          "Prehiding style removed to show containers."
        );
        style.remove();
      }
    },
  };
};
export type Hiding = ReturnType<typeof createHiding>;

/** Change the page for one item, as soon as its elements exist. */
export const createActionRunner = (runtime: Runtime, hiding: Hiding) => {
  const { background, page, signal } = runtime;
  const runScripts: RunScripts = async (container, scripts) => {
    await Promise.all(
      scripts.map(async (script) => {
        if (!signal.aborted) {
          await page.onOfferScript?.({ ...script, container });
        }
      })
    );
  };
  return async (data: Fields, decorate: Decorate, status: RenderStatus) => {
    const action = actions.get(String(data["type"]));
    const selector = textOf(data["selector"]) ?? "";
    const hidden = textOf(data["prehidingSelector"]);
    const apply = async (container: Element, { render }: Action) => {
      if (signal.aborted) {
        return;
      }
      await render(container, data["content"], decorate, runScripts);
      status.done(container);
    };
    if (hidden) {
      hiding.hide(hidden);
    }
    try {
      const containers = await whenSelected(selector, signal);
      if (action) {
        for (const container of containers) {
          if (action.repeat || status.wanted(container)) {
            background("personalization rendering", () =>
              apply(container, action)
            );
          }
        }
      }
    } finally {
      if (hidden) {
        hiding.show(hidden);
      }
    }
  };
};
export type RunAction = ReturnType<typeof createActionRunner>;
