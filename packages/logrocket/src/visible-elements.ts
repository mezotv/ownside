import { isShadowRoot } from "@ownside/replay/dom";

import { attributeOf, childrenOf, isElement, nameOf, parentOf } from "./dom.js";
import { createDurations } from "./durations.js";
import type { Durations } from "./durations.js";
import type { RecordedEvent } from "./encoder.js";
import { edgeKey, mostMatches } from "./filters.js";
import type { Filters } from "./filters.js";
import { arrayOf, isItems, itemsOf, member, numericOf } from "./items.js";
import type { Item } from "./items.js";
import { isText } from "./masking.js";
import { relevantParams } from "./matching.js";
import type { Mirror } from "./mirror.js";
import { operators } from "./operators.js";
import { matchesPath, pathStep } from "./selectors.js";
import type { PathStep } from "./selectors.js";
import type { Session } from "./session.js";
import type { EventObserver, Sink } from "./sink.js";
import type { Filter, Trigger, TriggerParam } from "./triggers.js";

const mostObserved = 100;
const mostEntries = 30;

/** What a trigger can ask about one node of the page. */
interface Candidate {
  element: Element;
  isStyleText: boolean;
  /** Undefined for elements. */
  text?: string | undefined;
}
type Edge = "end" | "none" | "start";
interface Watch {
  edge: Edge;
  filter: Filter;
  isCondition: boolean;
  isTimed: boolean;
  params: TriggerParam[];
  trigger: Trigger;
}
type Finder = (id: number) => Node | undefined;

const pathOf = (element: Element) => {
  const path: PathStep[] = [];
  let current: Element | undefined = element;
  while (current) {
    path.push(pathStep(current));
    const parent: Node | null = parentOf(current);
    if (!parent) {
      return path;
    }
    let next: Node = parent;
    if (isShadowRoot(parent)) {
      path.push({ nodeName: "$shadow-root" });
      next = parent.host;
    }
    current =
      isElement(next) && next.nodeName.toLowerCase() !== "body"
        ? next
        : undefined;
  }
  return path;
};
const isShown = (element: Element) => {
  const { display, visibility } = getComputedStyle(element);
  return (
    display !== "none" &&
    visibility === "visible" &&
    !attributeOf(element, "hidden")
  );
};
/** The text of an element without the parts that the recording leaves out. */
export const recordedText = (node: Node, mirror: Mirror): string => {
  const entry = mirror.get(node);
  if (!entry || entry.isTainted) {
    return "";
  }
  return isElement(node)
    ? Array.from(childrenOf(node), (child) => recordedText(child, mirror)).join(
        ""
      )
    : (isText(node) && node.data) || "";
};
const operatorOf = ({ name, operator }: TriggerParam) =>
  operators.get(
    name === "text" && operator === "contains" ? "containswholeword" : operator
  );
const valuesOf = ({ element, isStyleText, text }: Candidate, name: string) => {
  if (name === "text") {
    return text && !isStyleText ? [text] : [];
  }
  if (text !== undefined) {
    return [];
  }
  switch (name) {
    case "class": {
      return attributeOf(element, "class")?.split(" ") ?? [];
    }
    case "id": {
      return [attributeOf(element, "id") ?? undefined];
    }
    case "tag": {
      return [nameOf(element).toLowerCase()];
    }
    default: {
      return [];
    }
  }
};
const isMatch = (candidate: Candidate, param: TriggerParam) => {
  if (param.name === "selector") {
    return (
      candidate.text === undefined &&
      param.selectors.some((selector) =>
        matchesPath(pathOf(candidate.element), selector)
      )
    );
  }
  const test = operatorOf(param);
  return valuesOf(candidate, param.name).some((value) =>
    param.strings.some((wanted) => test?.(value, wanted))
  );
};
const matchesAnything = ({ params }: Watch) =>
  params.some(({ strings }) => strings.length === 0);
/** A node of the page itself, as opposed to one that was described in an event. */
const describeElement = (element: Element): Candidate[] => [
  { element, isStyleText: false },
  ...[...childrenOf(element)]
    .filter(({ nodeType }) => nodeType === Node.TEXT_NODE)
    .map((node) => ({
      element,
      isStyleText: nameOf(element) === "STYLE",
      text: node.textContent ?? "",
    })),
];

const watchFilter = (filter: Filter, isCondition: boolean): Watch[] => {
  const { transaction, trigger, type } = filter;
  const edges: [Edge, Trigger | undefined][] = [
    ["none", trigger],
    ["start", transaction?.start.trigger],
    ["end", transaction?.end.trigger],
  ];
  return edges.flatMap(([edge, used]) => {
    const params = used
      ? relevantParams("browser.NodeInitEvent", used.params)
      : [];
    return used && params.length > 0
      ? [
          {
            edge,
            filter,
            isCondition,
            isTimed:
              type === "visibleElementDuration" &&
              !isCondition &&
              edge === "none",
            params: params.filter(({ operator }) => operators.has(operator)),
            trigger: used,
          },
        ]
      : [];
  });
};

interface VisibleOptions {
  /** Look up a recorded node. */
  find: Finder;
  filters: Filters;
  /** Report matches as soon as an element exists, without waiting to see it. */
  isImmediate: boolean;
  session: Session;
  signal: AbortSignal;
  sink: Sink;
  textOf: (element: Element) => string;
}
/** Watch for elements that a trigger describes, and for how long they stay in view. */
export const createVisibleElements = ({
  filters,
  find,
  isImmediate,
  session,
  signal,
  sink,
  textOf,
}: VisibleOptions) => {
  const canObserve = !isImmediate && "IntersectionObserver" in window;
  let watches: Watch[] = [];
  let owners = new WeakMap<Element, Set<string>>();
  let observed = new Map<string, number>();
  let durations: Durations | undefined;
  let hasWarnedAboutLimit = false;
  let hasWarnedAboutBatch = false;

  const report = (uuids: string[], textContent?: string, time?: number) =>
    sink.add(
      "filter.VisibleElement",
      () => ({
        browserHref: sink.sanitizeUrl(location.href),
        textContent,
        uuids,
      }),
      { time }
    );
  const isFull = (uuid: string) => {
    const filter = filters.filters.find((entry) => entry.uuid === uuid);
    const count = filters.countOf(uuid);
    return (
      !filter ||
      (filter.trigger !== undefined && count >= mostMatches - 1) ||
      count >= mostMatches ||
      (filter.onlyMatchOnce && !(filter.transaction && count === 0))
    );
  };
  const handle = (
    entry: IntersectionObserverEntry,
    source: IntersectionObserver
  ) => {
    const { isIntersecting, target } = entry;
    if (!isIntersecting || !isShown(target)) {
      return;
    }
    const pending: string[] = [];
    let isFinished = true;
    for (const key of owners.get(target) ?? []) {
      const uuid = key.split("|").at(-1) ?? key;
      const filter = filters.filters.find((known) => known.uuid === uuid);
      const isCondition = filters.conditions.some(({ rules }) =>
        rules.some((rule) => rule.uuid === key)
      );
      const count = filters.countOf(uuid);
      const isDone = filter
        ? (filter.onlyMatchOnce && count > 0) || count >= mostMatches
        : !isCondition || filters.isActive(key) || Boolean(session.current());
      if (!isDone) {
        pending.push(key);
      }
      isFinished &&= isCondition || isFull(uuid);
    }
    if (isFinished) {
      source.unobserve(target);
    }
    if (pending.length > 0) {
      report(pending, textOf(target));
    }
  };
  const observer = canObserve
    ? new IntersectionObserver((entries, source) => {
        if (entries.length > mostEntries && !hasWarnedAboutBatch) {
          hasWarnedAboutBatch = true;
          sink.log(
            "warn",
            "LogRocket: too many watched elements changed at the same time. Some visibility filters and error states can be missed."
          );
        }
        for (const entry of entries.slice(0, mostEntries)) {
          handle(entry, source);
        }
      })
    : undefined;
  signal.addEventListener("abort", () => observer?.disconnect(), {
    once: true,
  });
  const observeElement = (element: Element, key: string, watch: Watch) => {
    const known = owners.get(element);
    if (known) {
      known.add(key);
      return;
    }
    const count = observed.get(key) ?? 0;
    if (count < mostObserved) {
      owners.set(element, new Set([key]));
      observer?.observe(element);
      observed.set(key, count + 1);
    } else if (!hasWarnedAboutLimit) {
      hasWarnedAboutLimit = true;
      const [param] = watch.trigger.params;
      sink.log(
        "warn",
        `LogRocket: maximum number of elements for filter ${key} matching on "${param?.name ?? ""} ${param?.operator ?? ""} '${param?.strings[0] ?? ""}'" reached. Further matches will not be recorded. Consider making the filter condition more specific.`
      );
    }
  };
  const handleMatches = (
    watch: Watch,
    found: Candidate[] | undefined,
    time: number
  ) => {
    const { edge, filter, isTimed } = watch;
    const { uuid } = filter;
    if (isTimed) {
      for (const { element } of (found ?? []).toReversed()) {
        durations?.register(uuid, element);
      }
      return;
    }
    if (isImmediate && edge === "end" && !filters.isActive(uuid)) {
      return;
    }
    const key = edge === "none" ? uuid : edgeKey(uuid, edge);
    const last = found?.at(-1);
    if (isImmediate) {
      report([key], found?.[0]?.text, time);
    } else if (last) {
      observeElement(last.element, key, watch);
    } else {
      report([key]);
    }
  };
  /** The node and what is below it, with later siblings first. */
  const candidatesOf = (root: Item) => {
    const candidates: Candidate[] = [];
    const waiting = [root];
    while (waiting.length > 0) {
      const data = itemsOf(waiting.pop());
      const node = find(numericOf(data.id) ?? 0);
      const { textInfo } = data;
      if (node && isItems(textInfo) && node.parentElement) {
        candidates.push({
          element: node.parentElement,
          isStyleText: textInfo.isStyleNode === true,
          text: String(textInfo.textContent ?? ""),
        });
      } else if (node && isElement(node) && data.elementInfo) {
        candidates.push({ element: node, isStyleText: false });
      }
      const container = data.documentInfo ?? data.elementInfo;
      waiting.push(...arrayOf(member(container, "childNodes")));
    }
    return candidates;
  };
  const search = (root: Item, time: number) => {
    const open = watches.filter((watch) => {
      const { filter, isCondition, isTimed } = watch;
      const { uuid } = filter;
      const limit = filter.onlyMatchOnce ? 1 : mostMatches;
      const isOpen = isCondition
        ? !session.current() && !filters.isActive(uuid)
        : isTimed || filters.countOf(uuid) < limit;
      if (isOpen && matchesAnything(watch)) {
        handleMatches(watch, undefined, time);
        return false;
      }
      return isOpen;
    });
    if (open.length === 0) {
      return;
    }
    const candidates = candidatesOf(root);
    for (const watch of open) {
      const found = candidates.filter(
        (candidate) =>
          !(
            watch.filter.isErrorState &&
            nameOf(candidate.element) === "TEXTAREA"
          ) && watch.params.some((param) => isMatch(candidate, param))
      );
      if (found.length > 0) {
        handleMatches(watch, found, time);
      }
    }
  };
  const startDurations = () => {
    const isUsed = filters.filters.some(
      ({ type }) => type === "visibleElementDuration"
    );
    if (durations || !canObserve || !isUsed) {
      return;
    }
    durations = createDurations(
      {
        isVisible: isShown,
        matches(uuid, element) {
          const watch = watches.find(({ filter }) => filter.uuid === uuid);
          return (
            !watch ||
            watch.params.length === 0 ||
            matchesAnything(watch) ||
            describeElement(element).some((candidate) =>
              watch.params.some((param) => isMatch(candidate, param))
            )
          );
        },
        onClose(uuid, duration, time) {
          sink.add("filter.Match", () => ({ duration, uuids: [uuid] }), {
            time,
          });
        },
        onLimit(uuid) {
          sink.log(
            "warn",
            `LogRocket: the visibility filter ${uuid} already times as many elements as it can. It skips the others.`
          );
        },
      },
      signal
    );
  };
  const observeEvent: EventObserver = {
    isReady: () => filters.isConfigured,
    observe({ data, time, type }: RecordedEvent) {
      if (watches.length === 0 || (!isImmediate && !observer)) {
        return;
      }
      if (type === "browser.NodeInitEvent") {
        search(data.rootNode, time);
      } else if (type === "browser.NodeChangeEvent") {
        for (const change of arrayOf(data.addedOrMoved)) {
          if (!member(change, "isRemoved")) {
            search(member(change, "nodeData"), time);
          }
        }
        durations?.onDomChange();
      }
    },
  };
  /** Follow the triggers that are configured now. */
  const configure = () => {
    watches = [
      ...filters.conditions.flatMap(({ rules }) =>
        rules.flatMap((rule) => watchFilter(rule, true))
      ),
      ...filters.filters.flatMap((filter) => watchFilter(filter, false)),
    ].toSorted(
      (first, second) =>
        Number(second.edge === "end") - Number(first.edge === "end")
    );
    startDurations();
  };
  if (filters.isConfigured) {
    configure();
  }
  return {
    configure,
    flush: () => durations?.flush(),
    observer: observeEvent,
    reset() {
      observer?.disconnect();
      owners = new WeakMap();
      observed = new Map();
      hasWarnedAboutBatch = false;
      hasWarnedAboutLimit = false;
      durations?.dispose();
      durations = undefined;
      watches = [];
    },
    /** Report the last durations and stop measuring, because the page goes away. */
    stop() {
      observer?.disconnect();
      durations?.flush();
      durations?.dispose();
      durations = undefined;
    },
  };
};
export type VisibleElements = ReturnType<typeof createVisibleElements>;
