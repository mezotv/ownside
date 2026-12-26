import type { Mirror } from "@ownside/replay/mirror";
import {
  EventType,
  IncrementalSource,
  MouseInteraction,
} from "@ownside/replay/protocol";
import type { ReplayEvent } from "@ownside/replay/protocol";

import { wallSeconds } from "./clock.js";
import type { Hub } from "./hub.js";
import { patch } from "./patch.js";
import type { ReplayBreadcrumb } from "./replay-events.js";
import { interactiveParent } from "./replay-nodes.js";

interface Click {
  breadcrumb: ReplayBreadcrumb;
  element: Element;
  count: number;
  mutationAfter?: number | undefined;
  scrollAfter?: number | undefined;
}
interface ClickOptions {
  /** How long a click may take to change the page, in seconds. */
  timeout: number;
  ignoreSelector: string;
  route: () => string | undefined;
  report: (breadcrumb: ReplayBreadcrumb) => void;
}

const changes = new Set<number>([
  IncrementalSource.Mutation,
  IncrementalSource.StyleSheetRule,
  IncrementalSource.StyleDeclaration,
  IncrementalSource.AdoptedStyleSheet,
  IncrementalSource.CanvasMutation,
  IncrementalSource.Selection,
  IncrementalSource.MediaInteraction,
]);
const scrollLimit = 0.3;
const threshold = 3;

/** Whether the page should answer a click on this element at once. */
const expectsAnswer = (element: Element, ignoreSelector: string) => {
  if (ignoreSelector && element.matches(ignoreSelector)) {
    return false;
  }
  if (element instanceof HTMLInputElement) {
    return ["button", "submit"].includes(element.getAttribute("type") ?? "");
  }
  if (element instanceof HTMLAnchorElement) {
    const target = element.getAttribute("target");
    return !element.hasAttribute("download") && (!target || target === "_self");
  }
  return element instanceof HTMLButtonElement;
};

/** Find clicks without effect and clicks that a visitor repeats. */
export class ClickWatch {
  readonly #options: ClickOptions;
  #clicks: Click[] = [];
  #mutationAt = 0;
  #scrollAt = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(hub: Hub, options: ClickOptions) {
    this.#options = options;
    // A new window answers the click as well.
    patch(
      hub,
      window,
      "open",
      (original) =>
        new Proxy(original, {
          apply: (target, _receiver, args: Parameters<Window["open"]>) => {
            this.#mutationAt = wallSeconds();
            return target.apply(window, args);
          },
        })
    );
  }
  add(breadcrumb: ReplayBreadcrumb, element: Element) {
    if (
      breadcrumb.data?.nodeId === undefined ||
      !expectsAnswer(element, this.#options.ignoreSelector) ||
      this.#clicks.some(
        (click) =>
          click.element === element &&
          Math.abs(click.breadcrumb.timestamp - breadcrumb.timestamp) < 1
      )
    ) {
      return;
    }
    this.#clicks.push({ breadcrumb, count: 0, element });
    if (this.#clicks.length === 1) {
      this.#schedule();
    }
  }
  /** Learn from the recording what happened after a click. */
  observe(event: ReplayEvent, mirror: Mirror | undefined) {
    if (event.type !== EventType.IncrementalSnapshot) {
      return;
    }
    const { data, timestamp } = event;
    if (changes.has(data.source)) {
      this.#mutationAt = timestamp / 1000;
    } else if (data.source === IncrementalSource.Scroll) {
      this.#scrollAt = timestamp / 1000;
    } else if (
      data.source === IncrementalSource.MouseInteraction &&
      data.type === MouseInteraction.Click
    ) {
      const node = mirror?.node(data.id);
      const element = node instanceof Element && interactiveParent(node);
      for (const click of this.#clicks) {
        click.count += Number(click.element === element);
      }
    }
  }
  stop() {
    clearTimeout(this.#timer);
    this.#clicks = [];
    this.#mutationAt = 0;
    this.#scrollAt = 0;
  }
  #schedule() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#check(), 1000);
  }
  #check() {
    const now = wallSeconds();
    const waiting: Click[] = [];
    for (const click of this.#clicks) {
      const { timestamp } = click.breadcrumb;
      const since = (time: number) =>
        time && timestamp <= time ? time - timestamp : undefined;
      click.mutationAfter ??= since(this.#mutationAt);
      click.scrollAfter ??= since(this.#scrollAt);
      if (timestamp + this.#options.timeout <= now) {
        this.#report(click);
      } else {
        waiting.push(click);
      }
    }
    this.#clicks = waiting;
    if (waiting.length > 0) {
      this.#schedule();
    }
  }
  #report({ breadcrumb, count, mutationAfter, scrollAfter }: Click) {
    const { route, timeout, report } = this.#options;
    // A change within the same millisecond is an answer, although the original misses it.
    const answered =
      (scrollAfter ?? Number.POSITIVE_INFINITY) <= scrollLimit ||
      (mutationAfter ?? Number.POSITIVE_INFINITY) <=
        Math.min(threshold, timeout);
    const context = {
      ...breadcrumb.data,
      route: route(),
      url: location.href,
    };
    const { message, timestamp } = breadcrumb;
    if (!answered) {
      const waited = Math.min(mutationAfter || timeout, timeout) * 1000;
      report({
        category: "ui.slowClickDetected",
        data: {
          ...context,
          clickCount: count || 1,
          endReason: waited < timeout * 1000 ? "mutation" : "timeout",
          timeAfterClickMs: waited,
        },
        message,
        timestamp,
        type: "default",
      });
    } else if (count > 1) {
      report({
        category: "ui.multiClick",
        data: { ...context, clickCount: count, metric: true },
        message,
        timestamp,
        type: "default",
      });
    }
  }
}
