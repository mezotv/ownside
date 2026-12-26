import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";

import { matchesAddress } from "./addresses.js";
import { isMatch, ownerOf, parentNodeOf, rootOf } from "./elements.js";
import type { ActivityEvent } from "./events.js";
import { activity, pageViewName } from "./events.js";
import type { Hub } from "./hub.js";
import { clickSource } from "./integrations.js";
import { findTarget, hasText, hostOf, isOwn, queryDeep } from "./locate.js";
import { isPress } from "./nodes.js";
import type {
  CustomEvent,
  CustomEventTarget,
  TargetSelector,
} from "./settings.js";
import { startTargetCheck } from "./target-check.js";

const hoverDelay = 500;

interface Match {
  element: Element;
  event: CustomEvent;
  target: CustomEventTarget;
}
type Kind = "click" | "hover" | "input";
type Bind = (root: Document | ShadowRoot, signal: AbortSignal) => void;

const parentIn = (item: Node): Node | null =>
  parentNodeOf(item) ?? hostOf(item) ?? null;
const chain = (element: Element) => {
  const items: Node[] = [];
  for (let item: Node | null = element; item; item = parentIn(item)) {
    items.push(item);
  }
  return items;
};
const elementsOf = (items: Node[]) =>
  // SAFETY: Only elements have this node type.
  items.filter((item) => memberOf(item, "nodeType") === 1) as Element[];

/** The element that a selector means when the visitor used something inside it. */
const resolve = (selector: string, element: Element) => {
  const inFrame = ownerOf(element) !== document;
  if (inFrame !== selector.includes("|iframe|")) {
    return;
  }
  const around = chain(element);
  if (!/\|(?:shadow-root|iframe)\|/u.test(selector)) {
    if (isMatch(element, selector)) {
      return element;
    }
    if (!/:scope/iu.test(selector)) {
      // Of several matches the outermost one counts.
      return elementsOf(around.slice(1)).findLast(
        (item) => rootOf(item) === document && isMatch(item, selector)
      );
    }
  }
  const last = selector.split(/\|(?:shadow-root|iframe)\|/u).at(-1) ?? "";
  if (
    inFrame &&
    !elementsOf(around).some((item) => isMatch(item, last.trim()))
  ) {
    return;
  }
  return queryDeep(selector).find((item) => around.includes(item));
};
const accepts = (element: Element, wanted: TargetSelector) => {
  if (!hasText(element, wanted.text_filter)) {
    return false;
  }
  return (
    !Object.hasOwn(wanted, "order_filter") || findTarget(wanted) === element
  );
};
const matchOne = (
  element: Element,
  selector: TargetSelector
): Element | undefined => {
  try {
    const found = resolve(selector.selector ?? "", element);
    return found && accepts(found, selector) ? found : undefined;
  } catch {
    // The account wrote a selector that the browser does not know.
    return undefined;
  }
};
const matchesOf = (events: CustomEvent[], kind: Kind, element: Element) =>
  events.flatMap((event): Match[] => {
    for (const target of event.targets ?? []) {
      const found =
        target.event === kind
          ? matchOne(element, target.selector ?? {})
          : undefined;
      if (found) {
        return [{ element: found, event, target }];
      }
    }
    return [];
  });
const usedElement = (event: Event) =>
  // SAFETY: These events come from the elements of a page.
  (event.composedPath()[0] ?? event.target) as Element;

const documentOf = (frame: Element) => {
  // SAFETY: Only frames are passed here. Another origin has no document for us.
  const { contentDocument } = frame as HTMLIFrameElement;
  return contentDocument;
};
/** Listen in the page and in the frames that selectors name, also after they load again. */
const bindAll = (signal: AbortSignal, selectors: string[], bind: Bind) => {
  bind(document, signal);
  const outer = new Set(
    selectors.flatMap((selector) => {
      const steps = selector.split("|iframe|");
      return steps.slice(1).map((_, index) =>
        steps
          .slice(0, index + 1)
          .join("|iframe|")
          .trim()
      );
    })
  );
  if (outer.size === 0) {
    return;
  }
  const known = new Map<
    Element,
    { controller: AbortController; view: Document | null }
  >();
  const findFrames = () =>
    [...outer].flatMap((selector) => {
      try {
        return queryDeep(selector).filter(
          (item) => item.tagName === "IFRAME" && !isOwn(item)
        );
      } catch {
        return [];
      }
    });
  const watch = {
    onLoad(event: Event) {
      if (usedElement(event).tagName === "IFRAME") {
        watch.refresh();
      }
    },
    refresh() {
      const frames = new Set(findFrames());
      for (const [frame, { controller }] of known) {
        if (!frames.has(frame)) {
          controller.abort();
          known.delete(frame);
        }
      }
      for (const frame of frames) {
        const view = documentOf(frame);
        const current = known.get(frame);
        if (current?.view === view) {
          continue;
        }
        current?.controller.abort();
        const controller = new AbortController();
        known.set(frame, { controller, view });
        if (view) {
          const own = AbortSignal.any([signal, controller.signal]);
          bind(view, own);
          view.addEventListener("load", watch.onLoad, {
            capture: true,
            signal: own,
          });
        }
      }
    },
  };
  document.addEventListener("load", watch.onLoad, { capture: true, signal });
  watch.refresh();
};
const openRoots = () =>
  [...document.body.querySelectorAll("*")].flatMap((item) =>
    item.shadowRoot && !item.nodeName.startsWith("APPCUES-")
      ? [item.shadowRoot]
      : []
  );

type Report = (matches: Match[]) => void;
const watchClicks = (
  signal: AbortSignal,
  events: CustomEvent[],
  selectors: string[],
  report: Report
) => {
  const onClick = (event: Event) =>
    report(matchesOf(events, "click", usedElement(event)));
  bindAll(signal, selectors, (root, own) => {
    const options = { capture: true, signal: own };
    root.addEventListener("click", onClick, options);
    root.addEventListener(
      "keyup",
      (event) => {
        // SAFETY: A keyup event is always a keyboard event.
        if (isPress(event as KeyboardEvent)) {
          onClick(event);
        }
      },
      options
    );
  });
};
const watchInput = (
  signal: AbortSignal,
  events: CustomEvent[],
  selectors: string[],
  report: Report
) => {
  let reported = new WeakMap<Document, CustomEvent[]>();
  bindAll(signal, selectors, (root, own) => {
    const options = { capture: true, signal: own };
    root.addEventListener(
      "input",
      (event) => {
        const element = usedElement(event);
        const view = ownerOf(element);
        const before = reported.get(view) ?? [];
        const matches = matchesOf(events, "input", element).filter(
          (match) => !before.includes(match.event)
        );
        reported.set(view, [...before, ...matches.map((match) => match.event)]);
        report(matches);
      },
      options
    );
    root.addEventListener(
      "blur",
      () => {
        reported = new WeakMap();
      },
      options
    );
  });
};
const watchHover = (
  signal: AbortSignal,
  events: CustomEvent[],
  selectors: string[],
  report: Report
) => {
  const hovered = new Set<Element>();
  const stay = (element: Element, matches: Match[]) => {
    hovered.add(element);
    const cancel = later(signal, hoverDelay, () => report(matches));
    const left = new AbortController();
    element.addEventListener(
      "mouseleave",
      (event) => {
        if (usedElement(event) === element) {
          cancel();
          hovered.delete(element);
          left.abort();
        }
      },
      { signal: AbortSignal.any([signal, left.signal]) }
    );
  };
  const onHover = (event: Event) => {
    const matches = matchesOf(events, "hover", usedElement(event));
    for (const element of new Set(matches.map((match) => match.element))) {
      if (!hovered.has(element)) {
        stay(
          element,
          matches.filter((match) => match.element === element)
        );
      }
    }
  };
  bindAll(signal, selectors, (root, own) =>
    root.addEventListener("mouseover", onHover, { signal: own })
  );
  for (const root of openRoots()) {
    root.addEventListener("mouseover", onHover, { signal });
  }
};
const watchers = { click: watchClicks, hover: watchHover, input: watchInput };

const describe = ({ event, target }: Match, url: string): ActivityEvent => {
  const wanted = target.selector ?? {};
  return activity(String(event.name), {
    interaction: target.event,
    selector: {
      css: wanted.selector,
      ...(Object.hasOwn(wanted, "text_filter")
        ? { textFilter: wanted.text_filter }
        : null),
      ...(Object.hasOwn(wanted, "order_filter")
        ? { orderFilter: wanted.order_filter }
        : null),
    },
    url,
  });
};

/** Send the events that somebody defined in Appcues by pointing at elements. */
export const startCustomEvents = (hub: Hub) => {
  const { notices, signal, site } = hub;
  const all = site.bundle.events ?? [];
  if (all.length === 0) {
    return;
  }
  const announce = ({ attributes, name, timestamp }: ActivityEvent) => {
    const id = name.replace("appcues_custom:", "");
    const { interaction, selector, url } = attributes;
    void hub.announce(id, {
      id,
      interaction,
      name: id,
      source: clickSource,
      timestamp,
      url,
      ...Object.fromEntries(
        Object.entries(selector ?? {}).map(([key, value]) => [
          `selector.${key}`,
          value,
        ])
      ),
    });
  };
  let page = new AbortController();
  const watch = () => {
    page.abort();
    page = new AbortController();
    const own = AbortSignal.any([signal, page.signal]);
    const url = location.href;
    const events = all.filter(({ urls = [] }) =>
      urls.some((pattern) => pattern === "*" || matchesAddress(pattern, url))
    );
    if (site.flags.gates?.enableCTTTargetHealthCheck === true) {
      startTargetCheck(own, hub, events, url);
    }
    const report = (matches: Match[]) => {
      if (matches.length === 0) {
        return;
      }
      const found = matches.map((match) => describe(match, url));
      hub.send({ events: found, isUrgent: true, trigger: true });
      if (site.flags.gates?.enableCTTEventIntegrations) {
        for (const event of found) {
          announce(event);
        }
      }
    };
    for (const kind of ["click", "input", "hover"] as const) {
      const wanted = events.filter(({ targets = [] }) =>
        targets.some((target) => target.event === kind)
      );
      const selectors = wanted.flatMap(({ targets = [] }) =>
        targets.flatMap((target) =>
          target.event === kind ? (target.selector?.selector ?? []) : []
        )
      );
      if (wanted.length > 0) {
        watchers[kind](own, wanted, selectors, report);
      }
    }
  };
  watch();
  notices.activity.on(signal, ({ events = [] }) => {
    if (events.some(({ name }) => name === pageViewName)) {
      watch();
    }
  });
};
