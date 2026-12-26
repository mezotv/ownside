import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Report } from "./diagnostics.js";
import { channel } from "./signals.js";

/** Report a page visit or a click that the advertiser set up in Ads Manager. */
export interface EventRule {
  on: "click" | "navigate";
  /** Click rules apply to addresses that contain this address. */
  page: string;
  /** How a navigation rule compares the address with its target. */
  match: "contains" | "equals";
  /** A CSS selector for clicks, or an address for navigation. */
  target: string;
  event: string;
  parameters: {
    from: "element" | "path" | "query";
    source: string;
    numeric: boolean;
    currency?: string;
    name: string;
  }[];
}
/** Read contact fields when an element changes. */
export interface MatchRule {
  element: string;
  event: string;
  fields: { selector: string; name: string }[];
}
export interface PixelSettings {
  /** Features that this pixel must switch on. */
  enabled: string[];
  /** Features that this pixel switches off. */
  disabled: string[];
  countryCodes: string[];
  events: EventRule[];
  gateway?: { host: string; mode: string | undefined };
  matching: MatchRule[];
  /** Patterns that recognize other advertising tags: provider, kind, expression. */
  tags: { kind: number; pattern: string; provider: number }[];
}

const texts = (value: Value) => listOf(value).filter(isText);
const split = (value: Value) =>
  isText(value) && value ? value.split(",") : [];
/** Settings name a choice either by its position or by its label. */
const choice = (value: Value, labels: readonly string[]) =>
  isNumber(value)
    ? value
    : labels.indexOf(String(value ?? "").toUpperCase()) + 1;
const either = (fields: Fields, short: string, long: string) =>
  fields[long] ?? fields[short];

const parameterRule = (
  value: Value
): EventRule["parameters"][number] | undefined => {
  const fields = fieldsOf(value);
  const extractor = choice(either(fields, "ext", "extractor_type"), [
    "CSS",
    "PATH_PARAM_INDEX",
    "QUERY_PARAM_EQUALS",
  ]);
  const from = (["element", "path", "query"] as const)[extractor - 1];
  if (!from) {
    return;
  }
  const kind = choice(either(fields, "pt", "parameter_type"), [
    "CONTENT",
    "VALUE",
  ]);
  const currency = textOf(either(fields, "c", "currency"));
  const rule: EventRule["parameters"][number] = {
    from,
    name: String(either(fields, "ct", "content_type") ?? "").toLowerCase(),
    numeric: kind === 2,
    source: String(either(fields, "exv", "extractor_value") ?? ""),
  };
  if (currency) {
    rule.currency = currency;
  }
  return rule;
};
const eventRule = (value: Value): EventRule | undefined => {
  const fields = fieldsOf(value);
  const action = choice(either(fields, "at", "action_type"), [
    "CLICK",
    "NAVIGATE",
  ]);
  const event = textOf(either(fields, "et", "event_type"));
  if (!event || (action !== 1 && action !== 2)) {
    return;
  }
  const extractor = choice(either(fields, "ext", "extractor_type"), [
    "CSS",
    "TEXT_CONTAINS",
    "TEXT_EQUALS",
  ]);
  return {
    event,
    match: extractor === 2 ? "contains" : "equals",
    on: action === 1 ? "click" : "navigate",
    page: (textOf(fields.uri) ?? "").replace(/[?#].*$/u, ""),
    parameters: listOf(either(fields, "p", "parameters"))
      .map(parameterRule)
      .filter((rule) => rule !== undefined),
    target: String(either(fields, "exv", "extractor_value") ?? ""),
  };
};
const matchRule = (value: Value): MatchRule | undefined => {
  const { ev: event, val_el: inputs, watch_el: element } = fieldsOf(value);
  if (!isText(event) || !isText(element)) {
    return;
  }
  const fields = listOf(inputs).flatMap((pair) => {
    const [selector, name] = texts(pair);
    return selector && name ? [{ name, selector }] : [];
  });
  return { element, event, fields };
};

/** Read the settings that Snap returns for one pixel. */
export const parseSettings = (source: Fields): PixelSettings => {
  const { h: host, s: mode } = fieldsOf(source.gw);
  const settings: PixelSettings = {
    countryCodes: [...new Set([...split(source.ipg), ...split(source.t)])],
    disabled: texts(source.b),
    enabled: texts(source.a),
    events: listOf(source.ec)
      .map(eventRule)
      .filter((rule) => rule !== undefined),
    matching: listOf(source.asc)
      .map(matchRule)
      .filter((rule) => rule !== undefined),
    tags: listOf(source.tpd).flatMap((entry) => {
      const [provider, kind, pattern] = listOf(entry);
      return isNumber(provider) && isNumber(kind) && isText(pattern)
        ? [{ kind, pattern, provider }]
        : [];
    }),
  };
  if (isText(host) && host) {
    settings.gateway = { host, mode: textOf(mode) };
  }
  return settings;
};

/** Without settings Snap keeps event delivery and switches the extras off. */
const fallback: Fields = {
  b: ["BTC", "DT", "IP6", "MD", "TP", "APV", "GA"],
};

const optional = new Set(["AV3", "PII", "SHPFY"]);
const attempts = 3;

/** Every pixel on the page with its contact properties and its settings. */
export class Registry {
  readonly pixels = new Map<string, Fields>();
  readonly settings = new Map<string, PixelSettings>();
  readonly arrived = channel<{ id: string; settings: PixelSettings }>();
  private readonly pending = new Map<string, () => void>();
  private readonly load: (id: string) => string;
  private readonly report: Report;
  private readonly signal: AbortSignal;

  constructor(
    signal: AbortSignal,
    load: (id: string) => string,
    report: Report
  ) {
    this.signal = signal;
    this.load = load;
    this.report = report;
  }

  /** Remember a pixel. The first call for each ID also requests its settings. */
  add(id: string, properties: Fields) {
    const known = this.pixels.get(id);
    this.pixels.set(id, { ...known, ...properties });
    return known === undefined;
  }

  configure(id: string, source: Fields) {
    this.pending.get(id)?.();
    this.pending.delete(id);
    const settings = parseSettings(source);
    this.settings.set(id, settings);
    this.arrived.send({ id, settings });
  }

  async request(id: string) {
    const { promise, resolve } = Promise.withResolvers<null>();
    const stop = later(this.signal, 5000, () => {
      this.configure(id, fallback);
      this.report("CLTO");
    });
    this.pending.set(id, () => {
      stop();
      resolve(null);
    });
    this.signal.addEventListener("abort", () => resolve(null), { once: true });
    this.attempt(id, attempts);
    await promise;
  }

  private async attempt(id: string, remaining: number) {
    let problem = new Error("The settings are not valid JSON");
    let source: Fields | undefined;
    try {
      const response = await fetch(this.load(id), { signal: this.signal });
      if (response.ok) {
        source = parseFields(await response.text());
      } else {
        problem = new Error(`The settings request failed: ${response.status}`);
      }
    } catch (error) {
      // A blocked or failed request counts as one attempt.
      problem = error instanceof Error ? error : problem;
    }
    if (this.signal.aborted || !this.pending.has(id)) {
      return;
    }
    if (isFields(source)) {
      this.configure(id, source);
    } else if (remaining > 1) {
      later(this.signal, 200, () => this.attempt(id, remaining - 1));
    } else {
      this.configure(id, fallback);
      this.report("CLJ", problem);
    }
  }

  /** The initialized pixels that use a feature. */
  using(feature: string) {
    return [...this.pixels.keys()].filter((id) => {
      const settings = this.settings.get(id);
      return (
        settings !== undefined &&
        (optional.has(feature)
          ? settings.enabled.includes(feature)
          : !settings.disabled.includes(feature))
      );
    });
  }

  /** Start a feature once, as soon as any pixel uses it. */
  whenUsed(feature: string, start: () => void) {
    let started = false;
    this.arrived.subscribe(() => {
      if (!started && this.using(feature).length > 0) {
        started = true;
        start();
      }
    });
  }

  get countryCodes() {
    return [
      ...new Set(
        [...this.settings.values()].flatMap(({ countryCodes }) => countryCodes)
      ),
    ];
  }
}
