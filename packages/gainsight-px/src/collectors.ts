import { later } from "@ownside/core/client";
import { memberOf, watchSecrets } from "@ownside/core/forms";
import { observeHistory } from "@ownside/core/navigation";
import type { Fields } from "@ownside/core/values";

import type { AttributeCipher } from "./attribute-cipher.js";
import type { Elements } from "./elements.js";
import type { FeatureRules } from "./feature-rules.js";
import { leadOf, valuesOf } from "./forms.js";
import { isOffLimits, targetOf } from "./nodes.js";
import type { Run } from "./run.js";
import type { Settings } from "./settings.js";
import { isWebAppKey } from "./text.js";
import type { Tracker } from "./tracker.js";
import type { Visitor } from "./visitor.js";
import { visitorType } from "./visitor.js";

/** True for the whole page, or a selector that limits it to a part of the page. */
export type AutocaptureScope = boolean | { within: string };
export interface CollectorContext {
  autocapture: AutocaptureScope;
  cipher: AttributeCipher;
  elements: Elements;
  features: Pick<FeatureRules, "click">;
  run: Run;
  settings: Settings;
  signal: AbortSignal;
  /** Runs when a form names a lead. */
  onLead: (email: string, values: Fields) => void;
  tracker: Pick<Tracker, "track">;
  visitor: Visitor;
}

const isPressing = ({ code }: KeyboardEvent) =>
  code === "Enter" || code === "Space";
const takesText = (element: Element) =>
  element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;
const isReportable = (element: Element, type: string) => {
  const kind = memberOf(element, "localName");
  return (
    !["body", "html", "option"].includes(kind) &&
    (kind === "select") === (type === "change") &&
    (type !== "submit" || kind === "form") &&
    !isOffLimits(element)
  );
};
const eventTypes = new Map(
  Object.entries({ a: "linkClick", form: "formSubmit" })
);
const isWithin = (element: Element, scope: AutocaptureScope) =>
  scope === true ||
  (scope !== false &&
    memberOf(element, "closest").call(element, scope.within) !== null);

const reporter =
  ({
    autocapture,
    cipher,
    elements,
    features,
    settings,
    tracker,
    run,
  }: CollectorContext) =>
  (event: Event) => {
    const { signal: permission } = run;
    const target = targetOf(event, settings.is("usesShadowDom"));
    const isRightClick = event instanceof MouseEvent && event.button === 2;
    if (
      !settings.is("enableTag") ||
      !target ||
      isRightClick ||
      !isWithin(target, autocapture) ||
      !isReportable(target, event.type)
    ) {
      return;
    }
    const elementTree = elements.tree(target);
    const properties: Fields = { elementTree };
    if (event.type === "submit") {
      properties.fof = valuesOf(target);
    }
    const value = elements.value(target);
    if (value !== undefined) {
      properties.value = value;
    }
    features.click(target);
    const type = eventTypes.get(memberOf(target, "localName")) ?? "click";
    // PX reads the visitor after every listener of the event has run.
    const report = async () => {
      if (cipher.isOn) {
        properties.elementTree = await cipher.tree(elementTree);
      }
      if (!permission.aborted) {
        tracker.track({ properties, target, type });
      }
    };
    queueMicrotask(() => {
      void report();
    });
  };

/** Report clicks, choices and submitted forms. */
export const observeInteractions = (context: CollectorContext) => {
  const { autocapture, settings, onLead, signal, visitor } = context;
  if (autocapture === false) {
    return;
  }
  const report = reporter(context);
  const root = settings.eventRoot ?? document;
  const options = { capture: true, signal };
  const isPointer = settings.is("usePointerEvent");
  if (settings.isEnabled("click")) {
    let pressed: EventTarget | null = null;
    root.addEventListener(
      isPointer ? "pointerdown" : "mousedown",
      ({ target }) => {
        pressed = target;
      },
      options
    );
    root.addEventListener(
      isPointer ? "pointerup" : "mouseup",
      (event) => {
        const { target } = event;
        const isSame =
          pressed instanceof Node &&
          target instanceof Node &&
          (pressed === target || target.isEqualNode(pressed));
        if (isSame) {
          report(event);
        }
      },
      options
    );
    if (settings.is("keyboardTriggerClick")) {
      root.addEventListener(
        "keydown",
        (event) => {
          const { target } = event;
          if (
            event instanceof KeyboardEvent &&
            isPressing(event) &&
            target instanceof Element &&
            !takesText(target)
          ) {
            report(event);
          }
        },
        options
      );
    }
    root.addEventListener("change", report, options);
  }
  if (!settings.isEnabled("form") || isWebAppKey(visitor.product)) {
    return;
  }
  watchSecrets(signal);
  root.addEventListener("submit", report, options);
  // PX watches changes for clicks and for forms, and reports both.
  root.addEventListener("change", (event) => report(event), options);
  document.addEventListener(
    "submit",
    ({ target }) => {
      if (
        !settings.is("enableTag") ||
        !(target instanceof HTMLFormElement) ||
        !isWithin(target, autocapture) ||
        visitor.type !== String(visitorType.unknown)
      ) {
        return;
      }
      const lead = leadOf(target);
      if (lead) {
        onLead(lead.email, lead.values);
      }
    },
    { signal }
  );
};

/** Report a page view when the address changes without a new document. */
export const observePages = ({
  settings,
  signal,
  tracker,
}: Pick<CollectorContext, "settings" | "signal" | "tracker">) => {
  if (!settings.isEnabled("page")) {
    return;
  }
  const report = () => {
    if (settings.isEnabled("page")) {
      tracker.track({ type: "pageview" });
    }
  };
  if (settings.is("autoTrackHash")) {
    window.addEventListener("hashchange", report, { signal });
  }
  let popped = window.location.href;
  window.addEventListener(
    "popstate",
    (event) => {
      if ("singleSpa" in event) {
        return;
      }
      if (popped !== window.location.href) {
        popped = window.location.href;
        report();
      }
    },
    { signal }
  );
  let current = window.location.href;
  const stop = observeHistory(window.history, (args, method) => {
    const url = args.at(2);
    const previous = current;
    current = window.location.href;
    const isRepeat =
      method === "replaceState" &&
      url !== undefined &&
      new URL(url ?? "null", document.baseURI).href === previous;
    if (settings.is("enableTag") && !isRepeat) {
      later(signal, settings.number("pageViewDelay"), report);
    }
  });
  const follow = () => {
    current = window.location.href;
  };
  window.addEventListener("hashchange", follow, { signal });
  window.addEventListener("popstate", follow, { signal });
  signal.addEventListener("abort", stop, { once: true });
};
