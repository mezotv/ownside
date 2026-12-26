import { readJsonLd } from "./json-ld.js";
import type { JsonLdOptions } from "./json-ld.js";
import type { Value } from "./values.js";

/** How much text one recording may hold. */
const budget = 100_000;

/** What to do with a script that changed: send it, only remember it, or wait. */
export type CaptureState = "remember" | "send" | "wait";
interface Hooks extends JsonLdOptions {
  isHidden: (element: Element) => boolean;
  state: () => CaptureState;
  /** Returns false when the recording did not take the value. */
  send: (value: Value) => boolean;
}

const isElement = (node: Node | null): node is Element =>
  node?.nodeType === Node.ELEMENT_NODE;
const isJsonLd = (node: Node | null): node is HTMLScriptElement =>
  node instanceof HTMLScriptElement &&
  node.type.trim().toLowerCase() === "application/ld+json";
const scriptsIn = (node: Node): HTMLScriptElement[] => {
  if (isJsonLd(node)) {
    return [node];
  }
  return isElement(node)
    ? [...node.querySelectorAll("script")].filter(isJsonLd)
    : [];
};

/** Add the schema.org data of the page to its recording. */
export const watchJsonLd = (hooks: Hooks) => {
  const known = new WeakMap<HTMLScriptElement, string>();
  let left = budget;
  const read = (script: HTMLScriptElement) => {
    const state = hooks.state();
    if (
      left === 0 ||
      state === "wait" ||
      !script.isConnected ||
      hooks.isHidden(script)
    ) {
      return;
    }
    const found = readJsonLd(script.text, hooks);
    if (!found) {
      known.delete(script);
      return;
    }
    if (state === "remember") {
      known.set(script, found.text);
      return;
    }
    if (known.get(script) === found.text) {
      return;
    }
    if (found.text.length > left) {
      left = 0;
    } else if (hooks.send(found.value)) {
      known.set(script, found.text);
      left -= found.text.length;
    }
  };
  const observer = new MutationObserver((records) => {
    for (const { addedNodes, target, type } of records) {
      const owner = type === "characterData" ? target.parentNode : target;
      const changed = isJsonLd(owner) ? [owner] : [];
      for (const script of [
        ...changed,
        ...[...addedNodes].flatMap(scriptsIn),
      ]) {
        read(script);
      }
    }
  });
  observer.observe(document, {
    attributeFilter: ["type"],
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  return {
    /** Read every script again. Repeat those that were sent before, if asked. */
    scan(repeat = false) {
      for (const script of scriptsIn(document.documentElement)) {
        if (repeat) {
          known.delete(script);
        }
        read(script);
      }
    },
    stop: () => observer.disconnect(),
  };
};
export type JsonLdWatch = ReturnType<typeof watchJsonLd>;
