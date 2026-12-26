import { observeHistory } from "@ownside/core/navigation";

import type { createLifecycle } from "./core-lifecycle.js";
import { createBubbling, matchesAny } from "./core-match.js";
import {
  createElementChange,
  createElementExists,
  createEntersViewport,
  createHover,
  createTimeOnPage,
  createTimePlayed,
  createZoomChange,
} from "./core-watch.js";
import {
  isProcedure,
  isWord,
  itemList,
  memberOf,
  numberIn,
  wordOf,
} from "./items.js";
import type { Items } from "./items.js";
import { isWebAddress } from "./page-safety.js";
import type { Page } from "./page.js";
import type {
  EventRun,
  Satellite,
  Trigger,
  Turbine,
} from "./satellite-types.js";

const middleButton = 2;

export interface EventParts {
  lifecycle: () => ReturnType<typeof createLifecycle>;
  page: Page;
  satellite: Satellite;
  turbine: Turbine;
}
interface NamedEvents {
  /** Listeners that see every event of one name before the page does. */
  bubbling: ReturnType<typeof createBubbling>;
  listen: (name: string) => void;
}

const namedEvents = (
  target: Document | Window,
  { signal }: Page,
  { logger }: Turbine
): NamedEvents => {
  const bubbling = createBubbling(logger.warn);
  return {
    bubbling,
    listen: (name) =>
      target.addEventListener(
        name,
        (event) => {
          // SAFETY: Bubbling checks that the target is a node.
          const origin = event.target as Node | null;
          bubbling.evaluate(event, origin, { nativeEvent: event });
        },
        { capture: true, signal }
      ),
  };
};
/** Find the address that takes this window to another page after a click. */
const addressOf = (event: MouseEvent, host: Window) => {
  if (event.ctrlKey || event.metaKey || event.button === middleButton) {
    return;
  }
  // SAFETY: Clicks have a node or the document as their target.
  const origin = event.target as Node | null;
  const start = origin instanceof Element ? origin : origin?.parentElement;
  const link = start?.closest("a, A");
  const target = link?.getAttribute("target");
  const here =
    !target ||
    target === "_self" ||
    (target === "_top" && host.top === host) ||
    target === host.name;
  const address = memberOf(link, "href");
  // The browser opens other links itself, such as the ones that run a script.
  return here &&
    link?.getAttribute("href") &&
    isWord(address) &&
    isWebAddress(address)
    ? address
    : undefined;
};

const createChange = (page: Page, turbine: Turbine): EventRun => {
  const { bubbling, listen } = namedEvents(document, page, turbine);
  listen("change");
  return (settings, trigger) => {
    const values = [...itemList(settings.acceptableChangeValues)];
    if (isWord(settings.value)) {
      values.push({
        value: settings.value,
        valueIsRegex: Boolean(settings.valueIsRegex),
      });
    }
    bubbling.add(settings, (event) => {
      if (!values.length) {
        trigger(event);
        return true;
      }
      const actual = memberOf(event.target, "value");
      for (const value of values) {
        if (matchesAny(actual, [value])) {
          trigger(event);
        }
      }
      // The original treats a filtered change as unhandled, so parents see it too.
      return false;
    });
  };
};
const createClick = (page: Page, turbine: Turbine): EventRun => {
  const { host, later } = page;
  const { bubbling, listen } = namedEvents(document, page, turbine);
  const delayed = new WeakSet<Event>();
  listen("click");
  return (settings, trigger) =>
    bubbling.add(settings, (event) => {
      const { nativeEvent } = event;
      if (
        !(nativeEvent instanceof MouseEvent) ||
        // Activity Map sends copies of clicks with this mark.
        memberOf(nativeEvent, "s_fe")
      ) {
        return;
      }
      const delay = numberIn(settings.anchorDelay);
      if (delay && !delayed.has(nativeEvent)) {
        delayed.add(nativeEvent);
        const address = addressOf(nativeEvent, host);
        if (address) {
          nativeEvent.preventDefault();
          later(delay, () => host.location.assign(address));
        }
      }
      trigger(event);
    });
};
const createCustomEvent = (page: Page, turbine: Turbine): EventRun => {
  const { bubbling, listen } = namedEvents(page.host, page, turbine);
  const known = new Set<string>();
  return (settings, trigger) => {
    const type = wordOf(settings.type);
    if (!known.has(type)) {
      known.add(type);
      listen(type);
    }
    bubbling.add(settings, (event) => {
      const { nativeEvent } = event;
      if (memberOf(nativeEvent, "type") === type) {
        event.detail = memberOf(nativeEvent, "detail");
        trigger(event);
      }
    });
  };
};
const createDirectCalls = (
  satellite: Satellite,
  { logger }: Turbine
): EventRun => {
  const triggers = new Map<string, Trigger[]>();
  satellite.track = (given, detail) => {
    const identifier = given.trim();
    const group = triggers.get(identifier);
    if (!group) {
      logger.log(`"${identifier}" does not match any direct call identifiers.`);
      return;
    }
    const event: Items = { detail, identifier };
    for (const trigger of group) {
      trigger(event);
    }
    logger.log(
      `Rules using the direct call event type with identifier "${identifier}" have been triggered${detail ? " with additional detail:" : "."}`,
      ...(detail ? [detail] : [])
    );
  };
  return ({ identifier }, trigger) => {
    const name = String(identifier);
    triggers.set(name, [...(triggers.get(name) ?? []), trigger]);
  };
};
const createHistoryChange = ({ host, later, signal, undo }: Page): EventRun => {
  const triggers: Trigger[] = [];
  let last = host.location.href;
  let cancel: (() => void) | undefined;
  const check = () => {
    cancel?.();
    cancel = later(0, () => {
      const { href } = host.location;
      if (href !== last) {
        for (const trigger of triggers) {
          trigger();
        }
        last = href;
      }
    });
  };
  return (_, trigger) => {
    if (!triggers.length) {
      undo(observeHistory(host.history, check));
      host.addEventListener("popstate", check, { signal });
      host.addEventListener("hashchange", check, { signal });
    }
    triggers.push(trigger);
  };
};
const createTabEvent = (hidden: boolean, { signal }: Page): EventRun => {
  const triggers: Trigger[] = [];
  return (_, trigger) => {
    if (!triggers.length) {
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden === hidden) {
            for (const start of triggers) {
              start();
            }
          }
        },
        { capture: true, signal }
      );
    }
    triggers.push(trigger);
  };
};

/** Make the modules for events. Each one starts when a rule first needs it. */
export const createEvents = ({
  lifecycle,
  page,
  satellite,
  turbine,
}: EventParts) => {
  const simple = (name: string) => (): EventRun => {
    const { bubbling, listen } = namedEvents(document, page, turbine);
    listen(name);
    return (settings, trigger) =>
      bubbling.add(settings, (event) => {
        trigger(event);
      });
  };
  const bubbling = () => createBubbling(turbine.logger.warn);
  return {
    blur: simple("blur"),
    change: () => createChange(page, turbine),
    click: () => createClick(page, turbine),
    customCode:
      (): EventRun =>
      ({ source }, trigger) => {
        if (!isProcedure(source)) {
          throw new TypeError("settings.source is not a function");
        }
        // SAFETY: The code of an event takes the function that starts the rule.
        (source as (start: Trigger) => void)(trigger);
      },
    customEvent: () => createCustomEvent(page, turbine),
    dataElementChange: () => createElementChange(page, turbine),
    directCall: () => createDirectCalls(satellite, turbine),
    domReady: (): EventRun => {
      const stages = lifecycle();
      return (_, trigger) => stages.at("ready", trigger);
    },
    elementExists: () => createElementExists(page),
    entersViewport: () => createEntersViewport(page, turbine),
    focus: simple("focus"),
    historyChange: () => createHistoryChange(page),
    hover: () => createHover(page, bubbling()),
    keyDown: simple("keydown"),
    keyPress: simple("keypress"),
    keyUp: simple("keyup"),
    libraryLoaded: (): EventRun => (_, trigger) => trigger(),
    mediaEnded: simple("ended"),
    mediaLoadedData: simple("loadeddata"),
    mediaPause: simple("pause"),
    mediaPlay: simple("play"),
    mediaStalled: simple("stalled"),
    mediaTimePlayed: () => createTimePlayed(page, bubbling()),
    mediaVolumeChange: simple("volumechange"),
    mousedown: simple("mousedown"),
    orientationChange: (): EventRun => {
      const { host, signal } = page;
      return (_, trigger) =>
        host.addEventListener(
          "orientationchange",
          (event) =>
            trigger({ element: host, nativeEvent: event, target: host }),
          { signal }
        );
    },
    pageBottom: (): EventRun => {
      const stages = lifecycle();
      return (_, trigger) => stages.at("bottom", trigger);
    },
    submit: simple("submit"),
    tabBlur: () => createTabEvent(true, page),
    tabFocus: () => createTabEvent(false, page),
    timeOnPage: () => createTimeOnPage(page),
    windowLoaded: (): EventRun => {
      const stages = lifecycle();
      return (_, trigger) => stages.at("loaded", trigger);
    },
    zoomChange: () => createZoomChange(page),
  } satisfies Record<string, () => EventRun>;
};
