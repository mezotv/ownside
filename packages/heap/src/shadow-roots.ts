import { every, later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";

import { parentOf } from "./dom.js";
import type { Engine } from "./engine.js";

type Listen = (root: Pick<EventTarget, "addEventListener">) => void;
const longestWait = 7000;

const openRoots = (root: Element | ShadowRoot): ShadowRoot[] =>
  [...root.querySelectorAll("*")].flatMap(({ shadowRoot }) =>
    shadowRoot ? [shadowRoot, ...openRoots(shadowRoot)] : []
  );
/** Whether an element is part of the page and not hidden in a closed root. */
const isReachable = (start: Element) => {
  let element: Element | null = start;
  while (element) {
    if (/^(?:BODY|HTML)$/u.test(element.tagName)) {
      return true;
    }
    const parent = memberOf(element, "parentNode");
    if (parent instanceof ShadowRoot && parent.mode !== "open") {
      return false;
    }
    element = parentOf(element);
  }
  return false;
};
/** Only pass on events that can be seen from the page. */
const guarded = (root: ShadowRoot): Pick<EventTarget, "addEventListener"> => ({
  addEventListener(type, listener, options) {
    root.addEventListener(
      type,
      (event) => {
        const { target } = event;
        if (!(target instanceof Element) || !isReachable(target)) {
          return;
        }
        if (listener && "handleEvent" in listener) {
          listener.handleEvent(event);
        } else {
          listener?.(event);
        }
      },
      options
    );
  },
});

/** Changes and submitted forms stay inside a shadow root, so listen there too. */
export const watchShadowRoots = (
  { settings, signal }: Engine,
  listen: Listen
) => {
  const known = new WeakSet<ShadowRoot>();
  const add = (root: ShadowRoot, target = guarded(root)) => {
    if (!known.has(root)) {
      known.add(root);
      listen(target);
    }
  };
  const scan = () => {
    const { body } = document;
    if (body.shadowRoot) {
      add(body.shadowRoot, body.shadowRoot);
    }
    for (const root of openRoots(body)) {
      add(root, root);
    }
  };
  const watch = () => {
    const { prototype } = Element;
    const original = prototype.attachShadow;
    const attachShadow = function attachShadow(
      this: Element,
      init: ShadowRootInit
    ) {
      const root = original.call(this, init);
      if (root.mode === "open" && !signal.aborted) {
        add(root);
      }
      return root;
    };
    prototype.attachShadow = attachShadow;
    signal.addEventListener(
      "abort",
      () => {
        if (prototype.attachShadow === attachShadow) {
          prototype.attachShadow = original;
        }
      },
      { once: true }
    );
  };
  scan();
  if (!settings.salesforceAura) {
    watch();
    return;
  }
  // Salesforce replaces attachShadow while the page loads. Wait for its version.
  const native = Element.prototype.attachShadow;
  const cancelScan = every(signal, 400, scan);
  let isFinished = false;
  const finish = () => {
    if (!isFinished) {
      isFinished = true;
      cancelScan();
      scan();
      watch();
    }
  };
  const cancelCheck = every(signal, 200, () => {
    const isReplaced =
      Element.prototype.attachShadow !== native ||
      !String(native).includes("[native code]");
    if (isReplaced) {
      cancelCheck();
      finish();
    }
  });
  later(signal, longestWait, () => {
    cancelCheck();
    finish();
  });
};
