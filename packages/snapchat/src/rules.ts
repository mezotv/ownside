import { isFormToken } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";

import { find, watch } from "./controls.js";
import type { Environment } from "./environment.js";
import { append, codeOf, isPersonal } from "./properties.js";
import type { EventRule, Registry } from "./settings.js";

const position = /:nth-child\(\d+\)/gu;
/** Loosen a selector from its end until it matches something. */
const locate = (page: Document, selector: string): Element | null => {
  const element = find(page, selector);
  const last = [...selector.matchAll(position)].at(-1);
  if (element || !last) {
    return element;
  }
  return locate(
    page,
    selector.slice(0, last.index) + selector.slice(last.index + last[0].length)
  );
};

const plainAddress = (address: string) => {
  const url = new URL(address);
  for (const name of ["pixelSetupTool", "setupToolCheckTimestamp"]) {
    url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.toString();
};
const sameAddress = (left: string, right: string) => {
  try {
    return plainAddress(left) === plainAddress(right);
  } catch {
    return left === right;
  }
};

interface Parts {
  /** Contact details are read only where the site allowed matching. */
  matchingScope: Node | undefined;
  page: Environment;
  registry: Registry;
  signal: AbortSignal;
  track: (pixel: string, event: string, properties: Fields) => void;
}
/** Send the events that an advertiser set up for clicks and page addresses. */
export const observeRules = (parts: Parts) => {
  const { matchingScope, page, registry, signal, track } = parts;
  const { document: view } = page;

  const extract = ({
    from,
    numeric,
    source,
  }: EventRule["parameters"][number]) => {
    if (from === "path") {
      return page.location.pathname.split("/")[Number(source)];
    }
    if (from === "query") {
      return new URLSearchParams(page.location.search).get(source);
    }
    const element = find<HTMLInputElement>(view, source);
    if (element && isFormToken(element)) {
      return;
    }
    if (element?.matches("[type=password i]")) {
      return;
    }
    const text = element?.value || element?.textContent;
    if (!numeric) {
      return text;
    }
    const amount = Number(/[\d.]+/u.exec(text ?? "")?.[0]);
    return Number.isNaN(amount) ? undefined : amount;
  };
  const isAllowed = (code: string, source: EventRule["parameters"][number]) =>
    !isPersonal(code) ||
    (source.from === "element" &&
      matchingScope?.contains(find(view, source.source)));
  const send = (pixel: string, rule: EventRule) => {
    const properties = new Map<string, Value>([["ist", true]]);
    for (const parameter of rule.parameters) {
      const code = parameter.currency ? "e_pr" : codeOf(parameter.name);
      if (!code || !isAllowed(code, parameter)) {
        continue;
      }
      const value = extract(parameter);
      if (value === null || value === undefined) {
        continue;
      }
      if (parameter.currency) {
        properties.set("e_cur", parameter.currency);
        properties.set("e_pr", value);
      } else {
        properties.set(code, append(properties.get(code), value));
      }
    }
    track(pixel, rule.event, Object.fromEntries(properties));
  };

  let clicks = new AbortController();
  const connected = new Set<string>();
  signal.addEventListener("abort", () => clicks.abort(), { once: true });
  const connect = () => {
    for (const [pixel, { events }] of registry.settings) {
      for (const rule of events) {
        if (rule.on !== "click" || !page.address().includes(rule.page)) {
          continue;
        }
        const element = locate(view, rule.target);
        const key = `${rule.page} ${rule.target}`;
        if (element && !connected.has(key)) {
          connected.add(key);
          element.addEventListener("click", () => send(pixel, rule), {
            signal: clicks.signal,
          });
        }
      }
    }
  };
  const started = new Set<string>();
  const navigate = (pixel: string, address: string) => {
    for (const rule of registry.settings.get(pixel)?.events ?? []) {
      const matches =
        rule.match === "contains"
          ? address.includes(rule.target)
          : sameAddress(address, rule.target);
      if (rule.on === "navigate" && matches) {
        send(pixel, rule);
      }
    }
  };
  registry.arrived.subscribe(({ id, settings }) => {
    if (settings.events.length === 0 || started.has(id)) {
      return;
    }
    started.add(id);
    if (started.size === 1) {
      page.changes.subscribe(() => {
        clicks.abort();
        clicks = new AbortController();
        connected.clear();
        connect();
      });
      watch(signal, view.body, () => {
        connect();
        return false;
      });
    }
    page.changes.subscribe((address) => navigate(id, address));
  });
};
