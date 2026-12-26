import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { addedProduct, readCartId, removedProduct } from "./cart.js";
import type { VisitFacts } from "./conditions.js";
import type { Core } from "./core.js";
import { emptySearch } from "./search.js";
import { watchSections } from "./sections.js";
import { readRecord } from "./store.js";
import { reportClient } from "./wire.js";

const batchSize = 10;
const batchDelay = 5000;
const idleAfter = 5000;
const searchDelay = 300;
const activities = ["keypress", "mousemove", "scroll", "touchstart"] as const;
const depths = [25, 50, 75] as const;
const recordName = "commerceSignals";
const recordLife = 4 * 3_600_000;
const dwellTime = 10_000;
const dwellDepth = 50;
const dwellVisits = 3;
const productLimit = 10;

const categories: readonly (readonly [string, readonly string[]])[] = [
  ["checkout_completed", ["thank_you", "thank-you", "order_status", "orders"]],
  ["checkout", ["checkout", "checkouts"]],
  ["cart", ["cart"]],
  ["product", ["products"]],
  ["collection", ["collections"]],
];
const categoryOf = (path: string) => {
  const parts = new Set(path.toLowerCase().split("/"));
  return (
    categories.find(([, names]) =>
      names.some((name) => parts.has(name))
    )?.[0] ?? "unclassified"
  );
};
/** A short name for this page view (FNV-1a). */
const pageIdOf = (text: string) => {
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line no-bitwise, unicorn/prefer-code-point -- The hash is defined on UTF-16 units and bits.
    hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619);
  }
  // oxlint-disable-next-line no-bitwise -- The hash is an unsigned number.
  return (hash >>> 0).toString(16);
};
const scrollDepth = () => {
  const { scrollHeight } = document.documentElement;
  return scrollHeight === 0
    ? 0
    : Math.min(
        Math.round(
          ((window.scrollY + window.innerHeight) / scrollHeight) * 100
        ),
        100
      );
};

interface Shopping {
  addToCart: number | null;
  emptySearch: number | null;
  visits: { path: string; count: number }[];
}
const pastTime = (value: Fields[string]) => {
  const time = numberOf(value) ?? 0;
  return time > 0 && time <= Date.now() ? time : null;
};

const since = (time: number | null) =>
  time === null ? null : Date.now() - time;
/** Report how a visitor shops, for accounts with the commerce assistant. */
export const createSignals = (core: Core) => {
  const { config, identity, signal, store } = core;
  const brand = config.brandId;
  const controller = new AbortController();
  const active = AbortSignal.any([controller.signal, signal]);
  const pageId = pageIdOf(`${location.href}:${Date.now()}`);
  let cartId: string | undefined;
  let queue: Fields[] = [];
  let cancel: (() => void) | undefined;
  let deepest: number | null = null;

  const saved = readRecord(store, recordName);
  const fresh = (numberOf(saved.expiresAt) ?? 0) > Date.now();
  const shopping: Shopping = {
    addToCart: fresh ? pastTime(saved.addToCartTimestamp) : null,
    emptySearch: fresh
      ? pastTime(saved.latestZeroSearchResultsTimestamp)
      : null,
    visits: fresh
      ? listOf(saved.productPageVisits)
          .map(fieldsOf)
          .map(({ path, visitedCount }) => ({
            count: numberOf(visitedCount) ?? 0,
            path: textOf(path) ?? "",
          }))
          .filter(({ count, path }) => count > 0 && path)
      : [],
  };
  const save = () => {
    store.writeOwn(
      recordName,
      JSON.stringify({
        addToCartTimestamp: shopping.addToCart,
        expiresAt: Date.now() + recordLife,
        latestZeroSearchResultsTimestamp: shopping.emptySearch,
        productPageVisits: shopping.visits.map(({ count, path }) => ({
          path,
          visitedCount: count,
        })),
      })
    );
  };

  const deliver = async (batch: readonly Fields[]) => {
    await fetch(
      `https://${config.host}/frontendevents/cs?client=${reportClient}`,
      {
        body: JSON.stringify({ signals: [...batch] }),
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        method: "POST",
        signal,
      }
    );
  };
  const flush = () => {
    cancel?.();
    cancel = undefined;
    while (queue.length && store.analytics) {
      const batch = queue.slice(0, batchSize);
      queue = queue.slice(batchSize);
      void quietly(deliver(batch));
    }
  };
  const publish = (entry: Fields) => {
    queue.push(entry);
    if (queue.length >= batchSize) {
      flush();
    } else {
      cancel ??= later(active, batchDelay, flush);
    }
  };
  const describe = (type: string, payload: Fields): Fields => {
    const query = Object.fromEntries(new URLSearchParams(location.search));
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    return {
      type,
      timestamp: Date.now(),
      sdk_version: "1",
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      session: {
        suid: store.visit().id,
        buid: identity.clientId,
        integration_id: config.integrationId,
        locale: core.locale(),
        ...(cartId && { cart_id: cartId }),
        ...(brand !== undefined && { brand_id: brand }),
      },
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      page: {
        page_id: pageId,
        url: location.href,
        title: document.title,
        path: location.pathname,
        category: categoryOf(location.pathname),
        ...(document.referrer && { referrer: document.referrer }),
        ...(Object.keys(query).length > 0 && { query_params: query }),
      },
      payload,
    };
  };
  const report = (type: string, payload: Fields) =>
    publish(describe(type, payload));

  const { pathname } = location;
  let qualified = !/\/products\//iu.test(pathname);
  const opened = Date.now();
  /** A product counts when the visitor stayed and read. */
  const checkDwell = () => {
    if (
      !qualified &&
      Date.now() - opened >= dwellTime &&
      (deepest ?? 0) >= dwellDepth
    ) {
      qualified = true;
      const known = shopping.visits.find(({ path }) => path === pathname);
      if (known) {
        known.count += 1;
      } else {
        shopping.visits.push({ count: 1, path: pathname });
      }
      shopping.visits = shopping.visits
        .toSorted((left, right) => right.count - left.count)
        .slice(0, productLimit);
      save();
    }
  };

  const watchClicks = () => {
    document.addEventListener(
      "click",
      ({ target }) => {
        if (!(target instanceof Element)) {
          return;
        }
        const added = addedProduct(target);
        if (added) {
          report("add_to_cart", added.id ? { product_id: added.id } : {});
          shopping.addToCart ??= Date.now();
          save();
        }
        const removed = removedProduct(target);
        if (removed) {
          report(
            "remove_from_cart",
            removed.id ? { product_id: removed.id } : {}
          );
        }
      },
      { signal: active }
    );
  };
  const watchScroll = () => {
    const reached = new Set<number>();
    const measure = (initial: boolean) => {
      const depth = scrollDepth();
      const next = depths.filter(
        (limit) => depth >= limit && !reached.has(limit)
      );
      for (const limit of next) {
        reached.add(limit);
      }
      if (next.length || (initial && depth >= 100)) {
        report("scroll_depth", { depth, ...(initial && { auto_fired: true }) });
        deepest = Math.max(deepest ?? 0, depth);
        checkDwell();
      }
    };
    let planned = false;
    measure(true);
    window.addEventListener(
      "scroll",
      () => {
        if (!planned) {
          planned = true;
          requestAnimationFrame(() => {
            planned = false;
            if (!active.aborted) {
              measure(false);
            }
          });
        }
      },
      { signal: active }
    );
  };
  const watchActivity = () => {
    let idle = false;
    let stopTimer: (() => void) | undefined;
    const wait = () => {
      stopTimer?.();
      stopTimer = later(active, idleAfter, () => {
        idle = true;
        report("activity", { activity_type: "inactivity" });
      });
    };
    const watch = (name: (typeof activities)[number]) =>
      window.addEventListener(
        name,
        () => {
          if (idle) {
            idle = false;
            report("activity", { activity_type: name });
          }
          wait();
        },
        { passive: true, signal: active }
      );
    for (const name of activities) {
      watch(name);
    }
    wait();
  };
  const reportPage = (action: "enter" | "leave") => {
    report(
      `page_${action}`,
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        path: location.pathname,
        title: document.title,
        timestamp: Date.now(),
        action,
      }
    );
  };
  const start = async () => {
    cartId = await quietly(readCartId(active));
    if (active.aborted) {
      return;
    }
    reportPage("enter");
    window.addEventListener(
      "pagehide",
      () => {
        reportPage("leave");
        flush();
      },
      { signal: active }
    );
    watchClicks();
    watchScroll();
    watchActivity();
    watchSections(active, describe, publish);
    later(active, dwellTime, checkDwell);
    const query = emptySearch();
    if (query) {
      later(active, searchDelay, () => {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        report("zero_search_results", { query, method: "page" });
        shopping.emptySearch = Date.now();
        save();
      });
    }
  };
  return {
    facts: (): Omit<VisitFacts, "repeat"> => ({
      dwelledProducts: shopping.visits.filter(
        ({ count }) => count >= dwellVisits
      ).length,
      scrollDepth: deepest,
      sinceCart: since(shopping.addToCart),
      sinceEmptySearch: since(shopping.emptySearch),
    }),
    flush,
    start() {
      void start();
    },
    stop() {
      queue = [];
      controller.abort();
    },
  };
};
export type Signals = ReturnType<typeof createSignals>;
