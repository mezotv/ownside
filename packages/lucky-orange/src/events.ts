import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { TrackedEvent } from "./bus.js";
import type { Context } from "./context.js";
import type { Interaction } from "./interactions.js";
import type { Pages } from "./pages.js";
import type { Session } from "./session.js";
import type { Visitor } from "./visitor.js";

const heatmapEvents = new Set([
  "Page Exited",
  "Element Clicked",
  "Session Created",
]);
const formEvents = new Set([
  "Form Focused",
  "Form Blurred",
  "Form Input",
  "Form Submitted",
]);
const ruleTypes = new Set(["click", "focus", "submit"]);

export interface EventOptions {
  createdAt?: number;
  id?: string;
  /** `user` for events of the page, or the name of an integration. */
  namespace?: string;
  revenue?: number;
  type?: string[];
}

const escaped = /[$()*+.?[\\\]^{|}]/gu;
/** Match a text that can contain `*` for any characters. */
const matchesPattern = (text: string, pattern: string) => {
  const negated = pattern.startsWith("!");
  const source = (negated ? pattern.slice(1) : pattern)
    .replaceAll(escaped, String.raw`\$&`)
    .replaceAll(String.raw`\*`, String.raw`[\s\S]*`);
  return !negated && new RegExp(`^${source}$`, "iu").test(text);
};
const matchesUrl = (rule: Fields, href: string) => {
  const options = fieldsOf(fieldsOf(rule.trigger).options);
  const path = String(fieldsOf(options.url).path);
  switch (options.matchType ?? "contains") {
    case "contains": {
      return matchesPattern(href, `*${path}*`);
    }
    case "exact": {
      return href === path;
    }
    default: {
      return false;
    }
  }
};
const matchesElement = (rule: Fields, target: Element) => {
  const { selector } = fieldsOf(fieldsOf(rule.trigger).options);
  try {
    return target.closest(textOf(selector) ?? "") !== null;
  } catch {
    // The account may contain a selector that browsers do not accept.
    return false;
  }
};

export interface EventParts {
  pages: Pages;
  session: Session;
  visitor: Visitor;
}

/** Record events, including the ones that rules of the account define. */
export const createEvents = (
  { bus, queue, settings, signal }: Context,
  { pages, session, visitor }: EventParts
) => {
  const save = (
    name: string,
    meta: Fields | undefined,
    {
      createdAt,
      id,
      namespace = "sessions",
      revenue = 0,
      type = [],
    }: EventOptions
  ) => {
    const event: TrackedEvent = {
      createdAt: createdAt ?? settings.getCurrentServerTime(),
      hashes: { href: pages.getUrlHash(), path: pages.getPathHash() },
      meta,
      mood: 0,
      name,
      namespace,
      pageId: pages.getPageId(),
      revenue,
      sendToFormIngestion: formEvents.has(name),
      sendToHeatmaps: heatmapEvents.has(name),
      sendToIntegrations: true,
      sessionId: session.getSessionId(),
      type,
      uid: visitor.getVisitorId(),
    };
    if (event.sendToHeatmaps) {
      event.url = pages.getUrlHref();
    }
    bus.emit("Event Tracked", event);
    const known: Fields = { createdAt: event.createdAt };
    if (id !== undefined) {
      known.id = id;
    }
    queue.push("events", event, known);
    return event;
  };
  const track = (
    name: string,
    meta?: Fields,
    options: EventOptions = {}
  ): TrackedEvent | undefined => {
    if (signal.aborted || !name) {
      return;
    }
    session.touch();
    return save(name, meta, options);
  };
  const trackUser = (name: string, meta?: Fields) =>
    track(name, meta, {
      namespace: "user",
      revenue: numberOf(meta?.revenue) ?? 0,
    });
  const signalEvent = (name: string, meta?: Fields, createdAt?: number) =>
    track(name, meta, {
      ...(createdAt !== undefined && { createdAt }),
      type: ["signal"],
    });

  const rulesOf = (type: Value) =>
    settings
      .list("eventRules")
      .filter((rule) => fieldsOf(rule.trigger).type === type);
  const apply = (rule: Fields) =>
    trackUser(String(rule.name), { revenue: rule.revenue || 0 });
  bus.on("Page Viewed", ({ url }) => {
    const href = String(fieldsOf(url).href);
    for (const rule of rulesOf("url")) {
      if (matchesUrl(rule, href)) {
        apply(rule);
      }
    }
  });
  bus.on("Interaction Detected", ({ name, target }: Interaction) => {
    if (!target || !ruleTypes.has(name)) {
      return;
    }
    for (const rule of rulesOf("elementClick")) {
      const { interaction } = fieldsOf(fieldsOf(rule.trigger).options);
      if (interaction === name && matchesElement(rule, target)) {
        apply(rule);
      }
    }
  });
  return { save, signal: signalEvent, track, trackUser };
};
export type Events = ReturnType<typeof createEvents>;
