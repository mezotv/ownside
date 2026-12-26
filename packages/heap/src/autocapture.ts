import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import { decorateLink } from "./cross-domain.js";
import { closest, targetOf } from "./dom.js";
import { describePath, isIgnored } from "./element-path.js";
import type { Engine } from "./engine.js";
import { leavesPage, submitterOf } from "./leaving.js";
import { watchShadowRoots } from "./shadow-roots.js";
import { snapshotDefinitions, snapshotProperties } from "./snapshots.js";

/** True for the whole page, or a selector for the parts to capture. */
export type AutocaptureScope = boolean | { within: string };
interface Click {
  time: number;
  x: number;
  y: number;
}
const kinds = new Map([
  ["change", "BUILTIN_KIND_CHANGE"],
  ["click", "BUILTIN_KIND_CLICK"],
  ["submit", "BUILTIN_KIND_SUBMIT"],
]);
const builtin = ["change", "click", "submit"];
const rageClicks = 5;
const rageTime = 3000;
const rageDistance = 100;
const ignoredTypes = new Set(["mousedown", "mousemove"]);

/** Reports clicks, changes and submitted forms with the elements around them. */
export class Autocapture {
  readonly #clicks: Click[] = [];
  readonly #engine: Engine;
  readonly #scope: AutocaptureScope;
  readonly #seen = new WeakSet<Event>();
  constructor(engine: Engine, scope: AutocaptureScope) {
    this.#engine = engine;
    this.#scope = scope;
  }
  start() {
    const { signal } = this.#engine;
    const listen = (root: Pick<EventTarget, "addEventListener">) =>
      this.#listen(root);
    listen(window);
    watchShadowRoots(this.#engine, listen);
    if (/iPad|iPhone/iu.test(navigator.userAgent)) {
      this.#flushOften(signal);
    }
  }
  /** Report an event under its own type instead of as an interaction. */
  reportCustom(event: Event) {
    const details = this.#describe(event, true);
    if (details) {
      this.#engine.track(event.type, details);
    }
  }

  #listen(root: Pick<EventTarget, "addEventListener">) {
    const { settings, signal } = this.#engine;
    const { customEvents, disableInteractionEvents: disabled } = settings;
    const options = { capture: true, signal };
    const types = builtin.filter((type) => !disabled?.includes(type));
    for (const type of types) {
      root.addEventListener(type, (event) => this.#handle(event), options);
    }
    for (const type of customEvents ?? []) {
      if (type && !builtin.includes(type)) {
        root.addEventListener(
          type,
          (event) => this.reportCustom(event),
          options
        );
      }
    }
  }
  #handle(event: Event) {
    const isNew = !this.#seen.has(event);
    const details = this.#describe(event, false);
    if (details && details.hierarchy) {
      this.#engine.track("heap_autotrack", details, { name: "autotrack" });
    }
    if (isNew && event.type !== "change" && this.#isInScope(event)) {
      this.#afterPropagation(event);
    }
  }
  /** Send events before the browser follows a link or submits a form. */
  #afterPropagation(event: Event) {
    const finish = (seen: Event) => {
      window.removeEventListener(event.type, finish);
      if (seen !== event || event.defaultPrevented) {
        return;
      }
      if (event instanceof MouseEvent) {
        this.#follow(event);
      } else if (
        event.target instanceof HTMLFormElement &&
        memberOf(event.target, "target") !== "_blank"
      ) {
        this.#engine.leave();
      }
    };
    const isPlain =
      !(event instanceof MouseEvent) ||
      (event.button === 0 &&
        !(event.metaKey || event.shiftKey || event.ctrlKey || event.altKey) &&
        !submitterOf(targetOf(event)));
    if (isPlain) {
      const { signal } = this.#engine;
      window.addEventListener(event.type, finish, { signal });
    }
  }
  #follow(event: MouseEvent) {
    const link = targetOf(event)?.closest("a[href]");
    if (link instanceof HTMLAnchorElement && URL.canParse(link.href)) {
      decorateLink(this.#engine, link);
    }
    if (link && leavesPage(link)) {
      this.#engine.leave();
    }
  }
  #isInScope(event: Event) {
    const scope = this.#scope;
    if (scope === true || scope === false) {
      return scope;
    }
    return (
      closest(targetOf(event), (item) => item.matches(scope.within)) !== null
    );
  }
  #describe(event: Event, isCustom: boolean): Fields | undefined {
    const { type } = event;
    const target = targetOf(event);
    if (
      !target ||
      !(event.target instanceof Element) ||
      (ignoredTypes.has(type) && !isCustom) ||
      !this.#isInScope(event) ||
      isIgnored(this.#engine, event.target) ||
      this.#seen.has(event)
    ) {
      return undefined;
    }
    this.#seen.add(event);
    this.#remember(event);
    const { hierarchy, nodes } = describePath(this.#engine, target, type);
    const definitions = snapshotDefinitions(this.#engine, type, hierarchy);
    return {
      hierarchy,
      kind: kinds.get(type),
      nodes,
      snapshotProperties: snapshotProperties(this.#engine, definitions, event),
      source_properties: this.#isRage(event) ? { rage_click: true } : {},
    };
  }
  #remember(event: Event) {
    if (event instanceof MouseEvent) {
      if (this.#clicks.length > rageClicks) {
        this.#clicks.shift();
      }
      const { clientX: x, clientY: y, timeStamp: time } = event;
      this.#clicks.push({ time, x, y });
    }
  }
  #isRage(event: Event) {
    const clicks = this.#clicks;
    const [first] = clicks;
    const last = clicks.at(-1);
    return (
      event instanceof MouseEvent &&
      clicks.length >= rageClicks &&
      first !== undefined &&
      last !== undefined &&
      last.time - first.time <= rageTime &&
      clicks.every((one) =>
        clicks.every(
          (other) =>
            Math.round(Math.hypot(one.x - other.x, one.y - other.y)) <=
            rageDistance
        )
      )
    );
  }
  /** Safari on iOS can drop a page without telling it, so send early there. */
  #flushOften(signal: AbortSignal) {
    if (/CriOS/iu.test(navigator.userAgent)) {
      return;
    }
    const options = { capture: true, signal };
    const leave = () => this.#engine.leave();
    window.addEventListener("blur", leave, options);
    window.addEventListener("pagehide", leave, options);
    document.addEventListener("submit", leave, { signal });
    document.addEventListener(
      "click",
      (event) => {
        if (targetOf(event)?.closest("a, [onclick]")) {
          leave();
        }
      },
      { signal }
    );
  }
}
export const isScope = (value: AutocaptureScope) =>
  value === true || (value !== false && value.within !== "");
