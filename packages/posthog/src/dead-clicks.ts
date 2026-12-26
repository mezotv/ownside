import { defaultIgnored } from "./clicks.js";
import { describeElement } from "./element-properties.js";
import {
  isElement,
  isToolbar,
  matchesAny,
  pathOf,
  tagOf,
  targetOf,
} from "./elements.js";
import type { Host } from "./host.js";
import type { DeadClicksOptions } from "./options.js";
import { SelectionWatcher } from "./pointer-gesture.js";
import type { Properties } from "./values.js";

const checkDelay = 1000;
const mediaSelector = "canvas,video,audio,embed,object";
const defaults = {
  capture_clicks_with_modifier_keys: false,
  capture_dead_swipes: true,
  max_dead_swipes_per_page_load: 10,
  mutation_threshold_ms: 2500,
  scroll_threshold_ms: 100,
  selection_change_threshold_ms: 100,
  swipe_threshold_px: 30,
};
type Settings = typeof defaults & DeadClicksOptions;

interface Swipe {
  direction: "down" | "left" | "right" | "up";
  distance: number;
}
export interface Attempt {
  absoluteDelay?: number | undefined;
  event: Event;
  focusDelay?: number | undefined;
  mutationDelay?: number | undefined;
  node: Element;
  scrollDelay?: number | undefined;
  /** The click itself changed the selection. */
  selected: boolean;
  selectionDelay?: number | undefined;
  swipe?: Swipe;
  time: number;
  visibilityDelay?: number | undefined;
}
type Delay = "focusDelay" | "visibilityDelay";

/** A delay only counts within one second of the click. */
const within = (delay: number, limit = 1000) =>
  delay >= 0 && delay < limit ? delay : undefined;
const reached = (delay: number | undefined, limit: number) =>
  delay !== undefined && delay >= limit;
const below = (delay: number | undefined, limit: number) =>
  delay !== undefined && delay < limit;
const directionOf = (left: number, down: number): Swipe["direction"] => {
  if (Math.abs(left) < Math.abs(down)) {
    return down < 0 ? "up" : "down";
  }
  return left < 0 ? "left" : "right";
};

export type DeadClickListener = (attempt: Attempt, details: Properties) => void;

/** Watch for clicks and swipes after which nothing on the page changed. */
export class DeadClickWatcher {
  readonly #host: Host;
  readonly #settings: Settings;
  readonly #listener: DeadClickListener;
  readonly #controller = new AbortController();
  readonly #observer: MutationObserver;
  readonly #selection: SelectionWatcher;
  #attempts: Attempt[] = [];
  #observed = new WeakSet<Node>();
  #swipes = 0;
  #touch: { time: number; x: number; y: number } | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #lastFocus = -Infinity;
  #lastMutation: number | undefined;
  #lastScroll = -Infinity;
  #lastSelection = -Infinity;
  #lastVisibility = -Infinity;

  constructor(
    host: Host,
    options: DeadClicksOptions,
    listener?: DeadClickListener
  ) {
    this.#host = host;
    this.#settings = {
      ...defaults,
      ...options,
      ...(listener && { capture_dead_swipes: false }),
    };
    this.#listener =
      listener ?? ((attempt, details) => this.#capture(attempt, details));
    this.#observer = new MutationObserver((records) =>
      this.#onMutations(records)
    );
    this.#observe(document);
    const { signal } = this.#controller;
    this.#selection = new SelectionWatcher(signal, (time) =>
      this.#onSelection(time)
    );
    this.#listen(signal);
  }
  #listen(signal: AbortSignal) {
    const options = { capture: true, signal };
    window.addEventListener("click", (event) => this.#onClick(event), options);
    window.addEventListener("scroll", () => this.#onScroll(), options);
    window.addEventListener(
      "mousedown",
      (event) => this.#observePath(event),
      options
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        this.#lastVisibility = Date.now();
        this.#note("visibilityDelay");
      },
      { signal }
    );
    for (const type of ["blur", "focus"] as const) {
      window.addEventListener(
        type,
        () => {
          this.#lastFocus = Date.now();
          this.#note("focusDelay");
        },
        { signal }
      );
    }
    if (this.#settings.capture_dead_swipes) {
      const passive = { ...options, passive: true };
      window.addEventListener(
        "touchstart",
        (event) => this.#onTouchStart(event),
        passive
      );
      window.addEventListener(
        "touchend",
        (event) => this.#onTouchEnd(event),
        passive
      );
      window.addEventListener(
        "touchcancel",
        () => {
          this.#touch = undefined;
        },
        passive
      );
    }
  }
  discard() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#attempts = [];
    this.#touch = undefined;
  }
  dispose() {
    this.discard();
    this.#observer.disconnect();
    this.#observed = new WeakSet();
    this.#controller.abort();
  }

  #observe(root: Document | ShadowRoot) {
    if (this.#observed.has(root)) {
      return;
    }
    this.#observed.add(root);
    this.#observer.observe(root, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    this.#observeInside(root);
  }
  #observeInside(root: Element | Document | ShadowRoot) {
    if (isElement(root) && root.shadowRoot) {
      this.#observe(root.shadowRoot);
    }
    for (const { shadowRoot } of root.querySelectorAll("*")) {
      if (shadowRoot) {
        this.#observe(shadowRoot);
      }
    }
  }
  /** A shadow root can appear without a mutation, so look again at each click. */
  #observePath(event: Event) {
    for (const item of event.composedPath()) {
      if (isElement(item) && item.shadowRoot) {
        this.#observe(item.shadowRoot);
      }
    }
  }
  #onMutations(records: readonly MutationRecord[]) {
    for (const { addedNodes, target } of records) {
      if (target.isConnected) {
        this.#lastMutation = Date.now();
        for (const node of addedNodes) {
          if (isElement(node)) {
            this.#observeInside(node);
          }
        }
      }
    }
  }
  #onScroll() {
    const now = Date.now();
    this.#lastScroll = now;
    // Scrolling fires often, so PostHog samples it.
    if (now % 50 === 0) {
      for (const attempt of this.#attempts) {
        attempt.scrollDelay ??= now - attempt.time;
      }
    }
  }
  #onSelection(time: number) {
    this.#lastSelection = time;
    for (const attempt of this.#attempts) {
      const delay = time - attempt.time;
      if (delay >= 0) {
        attempt.selectionDelay = Math.min(
          attempt.selectionDelay ?? delay,
          delay
        );
      }
    }
  }
  #note(name: Delay) {
    for (const attempt of this.#attempts) {
      const delay = within(Date.now() - attempt.time);
      if (delay !== undefined) {
        attempt[name] = Math.min(attempt[name] ?? delay, delay);
      }
    }
  }

  #isIgnored(attempt: Attempt) {
    const { node, swipe, time } = attempt;
    if (isToolbar(node) || tagOf(node) === "html") {
      return true;
    }
    const repeated = this.#attempts.some(
      (item) =>
        Boolean(item.swipe) === Boolean(swipe) &&
        item.node === node &&
        Math.abs(item.time - time) < 1000
    );
    const { complete, path } = pathOf(node);
    return (
      repeated ||
      !complete ||
      matchesAny(path, this.#settings.css_selector_ignorelist ?? defaultIgnored)
    );
  }
  #add(attempt: Attempt) {
    if (!this.#host.capturing) {
      return;
    }
    const { time } = attempt;
    attempt.selectionDelay = within(
      time - this.#lastSelection,
      this.#settings.selection_change_threshold_ms
    );
    attempt.visibilityDelay = within(time - this.#lastVisibility);
    attempt.focusDelay = within(time - this.#lastFocus);
    this.#attempts.push(attempt);
  }
  #schedule() {
    if (this.#attempts.length > 0) {
      this.#timer ??= setTimeout(() => this.#check(), checkDelay);
    }
  }
  #onClick(event: MouseEvent) {
    this.#observePath(event);
    const node = targetOf(event);
    if (!isElement(node)) {
      return;
    }
    const attempt: Attempt = {
      event,
      node,
      selected:
        this.#selection.finish(event, node) &&
        this.#settings.selection_change_threshold_ms > 0,
      time: Date.now(),
    };
    const modified =
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
    const inLink = pathOf(node).path.some((item) => tagOf(item) === "a");
    if (
      (this.#settings.capture_clicks_with_modifier_keys || !modified) &&
      !inLink &&
      !this.#isIgnored(attempt)
    ) {
      this.#add(attempt);
    }
    this.#schedule();
  }
  #onTouchStart(event: TouchEvent) {
    this.#observePath(event);
    const [touch] = event.touches;
    this.#touch =
      touch && event.touches.length === 1 && this.#host.capturing
        ? { time: Date.now(), x: touch.clientX, y: touch.clientY }
        : undefined;
  }
  #onTouchEnd(event: TouchEvent) {
    const start = this.#touch;
    this.#touch = undefined;
    const [end] = event.changedTouches;
    if (
      !start ||
      !end ||
      !this.#host.capturing ||
      this.#swipes >= this.#settings.max_dead_swipes_per_page_load
    ) {
      return;
    }
    const left = end.clientX - start.x;
    const down = end.clientY - start.y;
    const distance = Math.hypot(left, down);
    const responded = [
      this.#lastScroll,
      this.#lastMutation ?? -Infinity,
      this.#lastSelection,
    ].some((time) => time >= start.time);
    const onMedia = document
      .elementsFromPoint(start.x, start.y)
      .some((element) => element.matches(mediaSelector));
    const node = targetOf(event);
    if (
      distance < this.#settings.swipe_threshold_px ||
      responded ||
      onMedia ||
      !isElement(node)
    ) {
      return;
    }
    const attempt: Attempt = {
      event,
      node,
      selected: false,
      swipe: {
        direction: directionOf(left, down),
        distance: Math.round(distance),
      },
      time: Date.now(),
    };
    if (!this.#isIgnored(attempt)) {
      this.#add(attempt);
    }
    this.#schedule();
  }

  #check() {
    this.#timer = undefined;
    const attempts = this.#attempts;
    this.#attempts = [];
    if (this.#host.capturing) {
      for (const attempt of attempts) {
        this.#judge(attempt);
      }
    }
    this.#schedule();
  }
  #judge(attempt: Attempt) {
    const limits = this.#settings;
    const last = this.#lastMutation;
    if (last !== undefined && last >= attempt.time) {
      attempt.mutationDelay ??= last - attempt.time;
    }
    const waited = Date.now() - attempt.time;
    attempt.absoluteDelay = waited;
    const responded =
      attempt.selected ||
      attempt.visibilityDelay !== undefined ||
      attempt.focusDelay !== undefined ||
      below(attempt.scrollDelay, limits.scroll_threshold_ms) ||
      below(attempt.mutationDelay, limits.mutation_threshold_ms) ||
      below(attempt.selectionDelay, limits.selection_change_threshold_ms);
    if (responded) {
      return;
    }
    const late = {
      absolute_timeout: waited >= limits.mutation_threshold_ms * 1.1,
      mutation_timeout: reached(
        attempt.mutationDelay,
        limits.mutation_threshold_ms
      ),
      scroll_timeout: reached(attempt.scrollDelay, limits.scroll_threshold_ms),
      selection_changed_timeout: reached(
        attempt.selectionDelay,
        limits.selection_change_threshold_ms
      ),
    };
    if (!Object.values(late).includes(true)) {
      if (waited < limits.mutation_threshold_ms) {
        this.#attempts.push(attempt);
      }
      return;
    }
    if (attempt.swipe) {
      if (this.#swipes >= limits.max_dead_swipes_per_page_load) {
        return;
      }
      this.#swipes += 1;
    }
    this.#listener(attempt, {
      ...late,
      event_timestamp: attempt.time,
      last_mutation_timestamp: last,
      visibility_changed_timeout: false,
    });
  }
  #capture(attempt: Attempt, details: Properties) {
    const { config } = this.#host;
    const name = attempt.swipe ? "$dead_swipe" : "$dead_click";
    const described = describeElement(attempt.node, attempt.event, {
      chainOnly: false,
      dropHashes: config.disable_capture_url_hashes,
      ignoredAttributes: this.#settings.element_attribute_ignorelist ?? [],
      maskAttributes: config.mask_all_element_attributes,
      maskText: config.mask_all_text,
    });
    const measured: Properties = {
      ...details,
      absolute_delay_ms: attempt.absoluteDelay,
      focus_changed_delay_ms: attempt.focusDelay,
      mutation_delay_ms: attempt.mutationDelay,
      scroll_delay_ms: attempt.scrollDelay,
      selection_changed_delay_ms: attempt.selectionDelay,
      visibility_changed_delay_ms: attempt.visibilityDelay,
    };
    this.#host.capture(
      name,
      {
        ...described?.properties,
        ...Object.fromEntries(
          Object.entries(measured).map(([key, value]) => [
            `${name}_${key}`,
            value,
          ])
        ),
        $dead_swipe_direction: attempt.swipe?.direction,
        $dead_swipe_distance_px: attempt.swipe?.distance,
      },
      { timestamp: new Date(attempt.time) }
    );
  }
}
