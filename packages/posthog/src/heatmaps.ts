import { memberOf } from "@ownside/core/forms";

import { DeadClickWatcher } from "./dead-clicks.js";
import type { Attempt } from "./dead-clicks.js";
import { isElement, isToolbar, tagOf, targetOf } from "./elements.js";
import type { Feature, Host } from "./host.js";
import type { CaptureResult } from "./options.js";
import { mayReportRage, RageClicks } from "./rageclick.js";
import { maskUrl, withoutHash } from "./urls.js";
import { isEmpty, isRecord, isText, omit, stringify } from "./values.js";
import type { Properties, Value } from "./values.js";
import { matchesWildcard } from "./wildcard.js";

const enabledKey = "$heatmaps_enabled_server_side";
const allowlistKey = "$heatmaps_url_allowlist";
const maxPoints = 1000;
const moveDelay = 500;
/** An event that covers several pages must not name one of them. */
const pageNames = [
  "$current_url",
  "$pathname",
  "$referrer",
  "$referring_domain",
  "$session_entry_url",
  "$session_entry_pathname",
  "$session_entry_referrer",
  "$session_entry_referring_domain",
];

const isAllowlist = (value: Value): value is string[] =>
  Array.isArray(value) &&
  value.every((item) => isText(item) && item.length > 0);
const isFixed = (target: EventTarget | null, root: Element | undefined) => {
  let element = isElement(target) ? target : null;
  while (element && element !== root && tagOf(element) !== "body") {
    if (["fixed", "sticky"].includes(getComputedStyle(element).position)) {
      return true;
    }
    element = memberOf(element, "parentElement");
  }
  return false;
};

/** Collect where visitors click and rest the pointer, per page address. */
export class Heatmaps implements Feature {
  readonly #host: Host;
  readonly #rage: RageClicks;
  #enabled: boolean;
  /** Undefined until the project's settings are known. Null allows every page. */
  #allowlist: string[] | null | undefined;
  #points = new Map<string, Properties[]>();
  #clicks = new WeakMap<Event, { point: Properties; url: string }>();
  #controller: AbortController | undefined;
  #dead: DeadClickWatcher | undefined;
  #interval: ReturnType<typeof setInterval> | undefined;
  #moveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: Host) {
    this.#host = host;
    this.#rage = new RageClicks(host.config.rageclick);
    this.#enabled = Boolean(host.persistence.get(enabledKey));
    const saved = host.persistence.get(allowlistKey);
    if (saved === null || isAllowlist(saved)) {
      this.#allowlist = saved;
    }
  }
  get enabled() {
    const { capture_heatmaps: given, enable_heatmaps: older } =
      this.#host.config;
    if (this.#allowlist?.length === 0) {
      return false;
    }
    return given === undefined ? (older ?? this.#enabled) : given !== false;
  }

  start() {
    this.onOptions();
  }
  onOptions() {
    if (!this.enabled) {
      this.dispose();
    } else if (!this.#controller) {
      this.#listen();
    }
  }
  onSettings(settings: Properties | undefined) {
    if (!settings) {
      return;
    }
    if (!("heatmaps" in settings)) {
      if (this.#allowlist === undefined) {
        this.#setAllowlist(null);
      }
      return;
    }
    const { heatmaps: given } = settings;
    let allowlist: string[] | null = null;
    if (
      isRecord(given) &&
      given.urlAllowlistEnforced === true &&
      given.captureMode !== "all"
    ) {
      allowlist =
        given.captureMode === "url_allowlist" && isAllowlist(given.urlAllowlist)
          ? given.urlAllowlist
          : [];
    }
    this.#enabled = Boolean(given) && allowlist?.length !== 0;
    const { persistence } = this.#host;
    persistence.register({ [enabledKey]: this.#enabled });
    // A long list would not fit in a cookie.
    const fits = allowlist === null || stringify(allowlist).length <= 2000;
    if (given && fits) {
      persistence.register({ [allowlistKey]: allowlist });
    } else {
      persistence.unregister(allowlistKey);
    }
    this.#setAllowlist(allowlist);
    this.onOptions();
  }
  discard() {
    this.#clicks = new WeakMap();
    clearTimeout(this.#moveTimer);
    this.#points.clear();
    this.#dead?.discard();
  }
  dispose() {
    this.discard();
    clearInterval(this.#interval);
    this.#dead?.dispose();
    this.#dead = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
  }

  /** The page may rewrite addresses, so the list is applied to finished events instead. */
  get #rewrites() {
    const { before_send: filter, sanitize_properties: sanitize } =
      this.#host.config;
    return Boolean(filter ?? sanitize);
  }
  #isAllowed(url: string) {
    return (
      !this.#allowlist ||
      this.#allowlist.some((pattern) => matchesWildcard(url, pattern))
    );
  }
  #setAllowlist(allowlist: string[] | null) {
    this.#allowlist = allowlist;
    if (allowlist && !this.#rewrites) {
      for (const url of this.#points.keys()) {
        if (!this.#isAllowed(url)) {
          this.#points.delete(url);
        }
      }
    }
  }
  /** Remove addresses that the project does not allow from a finished event. */
  readonly filter = (event: CaptureResult): CaptureResult | undefined => {
    if (event.event !== "$$heatmap" || !this.#allowlist) {
      return event;
    }
    const { $heatmap_data: data } = event.properties;
    const allowed = Object.fromEntries(
      Object.entries(isRecord(data) ? data : {}).filter(([url]) =>
        this.#isAllowed(url)
      )
    );
    if (isEmpty(allowed)) {
      return;
    }
    const { $set_once: _once, ...rest } = event;
    return {
      ...rest,
      event: event.event,
      properties: omit(
        { ...event.properties, $heatmap_data: allowed },
        pageNames
      ),
      uuid: event.uuid,
    };
  };

  #listen() {
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const options = { capture: true, signal };
    window.addEventListener("beforeunload", () => this.#flush(), { signal });
    document.addEventListener(
      "click",
      (event) => this.#onClick(event),
      options
    );
    document.addEventListener(
      "mousemove",
      (event) => this.#onMove(event),
      options
    );
    document.addEventListener("visibilitychange", () => this.#schedule(), {
      signal,
    });
    this.#dead = new DeadClickWatcher(this.#host, {}, (attempt) =>
      this.#onDead(attempt)
    );
    this.#schedule();
  }
  #schedule() {
    clearInterval(this.#interval);
    const { capture_heatmaps: given } = this.#host.config;
    const interval =
      given === true || given === false
        ? undefined
        : given?.flush_interval_milliseconds;
    if (document.visibilityState === "visible") {
      this.#interval = setInterval(() => this.#flush(), interval || 5000);
    }
  }
  #currentUrl() {
    const { config } = this.#host;
    const url = maskUrl(
      config.disable_capture_url_hashes
        ? withoutHash(location.href)
        : location.href,
      config
    );
    return this.#rewrites || this.#isAllowed(url) ? url : undefined;
  }
  #describe(event: MouseEvent, type: string): Properties {
    const { scroll } = this.#host;
    const { left, top } = scroll.position();
    const fixed = isFixed(targetOf(event), scroll.root());
    return {
      target_fixed: fixed,
      type,
      x: event.clientX + (fixed ? 0 : left),
      y: event.clientY + (fixed ? 0 : top),
    };
  }
  #onClick(event: MouseEvent) {
    const url = this.#currentUrl();
    if (isToolbar(event.target) || !this.#host.capturing || !url) {
      return;
    }
    const point = this.#describe(event, "click");
    this.#clicks.set(event, { point, url });
    const target = targetOf(event);
    const click = { time: Date.now(), x: event.clientX, y: event.clientY };
    if (
      this.#rage.add(click, target) &&
      mayReportRage(target, this.#host.config.rageclick)
    ) {
      this.#add(url, { ...point, type: "rageclick" });
    }
    this.#add(url, point);
  }
  #onMove(event: MouseEvent) {
    if (isToolbar(event.target)) {
      return;
    }
    clearTimeout(this.#moveTimer);
    const page = location.href;
    const permitted = this.#host.capturing;
    this.#moveTimer = setTimeout(() => {
      const url = this.#currentUrl();
      if (permitted && this.#host.capturing && location.href === page && url) {
        this.#add(url, this.#describe(event, "mousemove"));
      }
    }, moveDelay);
  }
  #onDead({ event }: Attempt) {
    const click = this.#clicks.get(event);
    if (click && this.#host.capturing) {
      this.#clicks.delete(event);
      this.#add(click.url, { ...click.point, type: "deadclick" });
    }
  }

  /** Points wait until the project's settings say which pages may be reported. */
  get #settled() {
    return (
      this.#allowlist !== undefined ||
      Boolean(this.#host.config.advanced_disable_flags)
    );
  }
  get #size() {
    return [...this.#points.values()].flat().length;
  }
  #add(url: string, point: Properties) {
    if (this.#size >= maxPoints && !this.#settled) {
      return;
    }
    this.#points.set(url, [...(this.#points.get(url) ?? []), point]);
    if (this.#size >= maxPoints) {
      this.#flush();
    }
  }
  #flush() {
    if (this.#points.size === 0 || !this.#settled) {
      return;
    }
    const data = Object.fromEntries(this.#points);
    this.#points.clear();
    this.#host.capture("$$heatmap", { $heatmap_data: data });
  }
}
