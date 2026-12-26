import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { throttle } from "@ownside/replay/patch";

import { debounce } from "./batch.js";
import type { Context } from "./context.js";
import type { Events } from "./events.js";
import { isSensitive, isWritten, scramble } from "./privacy.js";
import { watchRage } from "./rage.js";

const reloadKey = "__lo_ins_reload_count";
const exitKey = "exitIntentFired";
const exitEdge = 50;
const escapeWindow = 1500;
const shortWindow = 1000;
const superRageWindow = 5000;
const directionMargin = 20;
const filled =
  /^grayscale\(.+\) brightness\((?<full>1)?.*\) contrast\(.+\) invert\(.+\) sepia\(.+\) saturate\(.+\)$/u;

/** Report once when something happens more than `limit` times in a period. */
const counter = (limit: number, period: number, report: () => void) => {
  let times: number[] = [];
  let quietUntil = 0;
  return () => {
    const now = Date.now();
    times = [...times, now].filter((time) => now - time <= period);
    if (times.length > limit && now >= quietUntil) {
      quietUntil = now + period;
      report();
    }
  };
};
const isPlain = ({ altKey, ctrlKey, metaKey, shiftKey }: KeyboardEvent) =>
  !altKey && !ctrlKey && !metaKey && !shiftKey;

/** How often the direction of the pointer changes. */
const createTurns = () => {
  let last: { x: number; y: number } | undefined;
  let direction = { x: 0, y: 0 };
  return ({ clientX, clientY }: MouseEvent) => {
    const moved = last && { x: clientX - last.x, y: clientY - last.y };
    last = { x: clientX, y: clientY };
    if (!moved) {
      return false;
    }
    const next = { x: Math.sign(moved.x), y: Math.sign(moved.y) };
    const turned =
      (next.x !== 0 &&
        next.x !== direction.x &&
        Math.abs(moved.x) > directionMargin) ||
      (next.y !== 0 &&
        next.y !== direction.y &&
        Math.abs(moved.y) > directionMargin);
    direction = next;
    return turned;
  };
};

const watchTiming = (signal: AbortSignal, report: (data: Fields) => void) => {
  const times: Fields = {
    dcl: null,
    fcp: null,
    fp: null,
    load: null,
    url: { path: location.pathname },
  };
  const finished = new AbortController();
  const read = (entries: PerformanceEntryList) => {
    for (const entry of entries) {
      if (entry instanceof PerformanceNavigationTiming) {
        times.dcl = Math.round(entry.domContentLoadedEventEnd);
        times.load = Math.round(entry.loadEventEnd);
      } else if (entry.name === "first-paint") {
        times.fp = Math.round(entry.startTime + entry.duration);
      } else if (entry.name === "first-contentful-paint") {
        times.fcp = Math.round(entry.startTime + entry.duration);
      }
    }
    if (
      !finished.signal.aborted &&
      ["dcl", "fcp", "fp", "load"].every((name) => times[name])
    ) {
      finished.abort();
      report(times);
    }
  };
  const observer = new PerformanceObserver((list) => read(list.getEntries()));
  read([
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("paint"),
  ]);
  const life = AbortSignal.any([finished.signal, signal]);
  if (!life.aborted) {
    observer.observe({ entryTypes: ["paint", "navigation"] });
    life.addEventListener("abort", () => observer.disconnect(), { once: true });
  }
};

const watchAutofill = (signal: AbortSignal, report: (name: string) => void) => {
  const known = new WeakSet<Element>();
  const mark = (target: EventTarget | null, isFilled: boolean) => {
    if (!(target instanceof Element) || known.has(target) === isFilled) {
      return;
    }
    if (isFilled) {
      known.add(target);
      target.setAttribute("autofilled", "");
      report("auto-fill");
    } else {
      known.delete(target);
      target.removeAttribute("autofilled");
      report("auto-fill-cancel");
    }
  };
  document.addEventListener(
    "animationstart",
    ({ animationName, target }) => {
      if (animationName === "onautofillstart") {
        mark(target, true);
      } else if (animationName === "onautofillcancel") {
        mark(target, false);
      }
    },
    { signal }
  );
  document.addEventListener(
    "input",
    // Only typing has data. Browsers fill a field without it.
    (event) => mark(event.target, !("data" in event)),
    { signal }
  );
  document.addEventListener(
    "transitionstart",
    ({ propertyName, target }) => {
      if (propertyName === "filter" && target instanceof Element) {
        const match = filled.exec(getComputedStyle(target).filter);
        if (match) {
          mark(target, Boolean(match.groups?.full));
        }
      }
    },
    { signal }
  );
};

const watchExit = (signal: AbortSignal, report: (type: string) => void) => {
  const leave = (event: MouseEvent) => {
    if (readStorage("sessionStorage", exitKey) !== "true") {
      writeStorage("sessionStorage", exitKey, "true");
      report(event.type);
    }
  };
  if (/Firefox|Safari/u.test(navigator.userAgent)) {
    document.addEventListener(
      "mouseout",
      (event) => {
        const { clientY, relatedTarget } = event;
        if (relatedTarget instanceof Node && document.contains(relatedTarget)) {
          return;
        }
        if (!relatedTarget || clientY <= exitEdge) {
          leave(event);
        }
      },
      { signal }
    );
  } else {
    document.addEventListener("mouseleave", leave, { signal });
  }
};

const watchReloads = (report: (count: number) => void) => {
  const [entry] = performance.getEntriesByType("navigation");
  if (!(entry instanceof PerformanceNavigationTiming)) {
    return;
  }
  if (entry.type !== "reload") {
    writeStorage("sessionStorage", reloadKey, null);
    return;
  }
  const count = Number(readStorage("sessionStorage", reloadKey) ?? 0) + 1;
  writeStorage("sessionStorage", reloadKey, String(count));
  if (count >= 2) {
    report(count);
  }
};

/** Whether a rule hides any of the text between the ends of a selection. */
const isHiddenIn = (range: Range, node: Node, byDefault: boolean): boolean =>
  range.intersectsNode(node) &&
  (node.nodeType === Node.TEXT_NODE
    ? isSensitive(node, byDefault) || isWritten(node)
    : [...node.childNodes].some((child) =>
        isHiddenIn(range, child, byDefault)
      ));
const selectedText = (byDefault: boolean) => {
  const selection = getSelection();
  const text = selection?.toString() ?? "";
  if (!selection || !text) {
    return text;
  }
  const ranges = Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index)
  );
  // Text in a field is not part of the page, so the range next to it is empty. Typed text is private.
  return ranges.some(
    (range) =>
      range.collapsed ||
      isHiddenIn(range, range.commonAncestorContainer, byDefault)
  )
    ? scramble(text)
    : text;
};

/** Notice behavior that suggests trouble, such as rage clicks. */
/** What belongs to the page, so that a visit that starts over does not repeat it. */
export interface Reported {
  hasTiming: boolean;
}

export const watchSignals = (
  { bus, settings, signal }: Context,
  events: Events,
  reported: Reported
) => {
  const emit = (name: string, data?: Fields, createdAt?: number) => {
    bus.emit("Signal Detected", { data: data ?? {}, name });
    events.signal(name, data, createdAt);
  };
  // This feature belongs to a plan of the account.
  const hasInsights = Boolean(
    fieldsOf(settings.get("features"))["insights.core"]
  );
  const listen = <Name extends keyof DocumentEventMap>(
    name: Name,
    handler: (event: DocumentEventMap[Name]) => void
  ) => document.addEventListener(name, handler, { capture: true, signal });

  const countRage = counter(2, superRageWindow, () => emit("super-rage-click"));
  const onClick = watchRage(
    signal,
    settings.has("site.privacy.scramble"),
    (data, since) => {
      const age = Date.now() - since;
      emit("rage-click", data, settings.getCurrentServerTime() - age - 1);
      countRage();
    }
  );
  window.addEventListener("click", onClick, { signal });

  const countEscapes = counter(2, escapeWindow, () => emit("multiple-escape"));
  const countFinds = counter(0, shortWindow, () => emit("find-shortcut"));
  listen("keydown", (event) => {
    if (event.key === "Escape" && isPlain(event)) {
      countEscapes();
    }
    const { altKey, ctrlKey, key, metaKey, shiftKey } = event;
    if (
      key?.toLowerCase() === "f" &&
      ctrlKey &&
      !altKey &&
      !metaKey &&
      !shiftKey
    ) {
      countFinds();
    }
  });

  const turns = createTurns();
  const countTurns = counter(3, shortWindow, () => emit("shaky-mouse"));
  const move = throttle((event: MouseEvent) => {
    if (turns(event)) {
      countTurns();
    }
  }, 50);
  window.addEventListener("mousemove", move.call, { signal });

  const select = debounce(() => {
    const text = selectedText(settings.has("site.privacy.scramble"));
    if (text) {
      emit("selected-text", { selectedText: text });
    }
  }, 300);
  listen("mouseup", () => select.call());
  listen("keyup", () => select.call());

  const changes = new WeakMap<EventTarget, number>();
  listen("change", ({ target }) => {
    if (!target) {
      return;
    }
    // Lucky Orange starts to count at two.
    const count = (changes.get(target) ?? 1) + 1;
    changes.set(target, count);
    if (count > 2) {
      emit("repeated-field", { count });
    }
  });

  watchReloads((count) => emit("reloaded-page", { count }));
  watchAutofill(signal, (name) => emit(name, {}));
  if (!reported.hasTiming) {
    watchTiming(signal, (data) => {
      reported.hasTiming = true;
      emit("timing", data);
    });
  }
  watchExit(signal, (type) => events.signal("Exit Intent", { type }));

  window.addEventListener(
    "error",
    (event) => {
      bus.emit("Error Detected", event);
      if (hasInsights) {
        events.signal("JavaScript Error", {
          columnNumber: event.colno,
          filename: event.filename,
          lineNumber: event.lineno,
          message: event.message,
          url: { path: location.pathname },
        });
      }
    },
    { signal }
  );
  bus.on("Interaction Detected", ({ name, payload }) => {
    const { tag } = fieldsOf(payload.e);
    if (
      hasInsights &&
      name === "click" &&
      !["a", "button", "input", "textarea"].includes(String(tag))
    ) {
      events.signal("Misleading Element", { e: payload.e, f: payload.f });
    }
  });
  signal.addEventListener(
    "abort",
    () => {
      move.cancel();
      select.cancel();
    },
    { once: true }
  );
};
