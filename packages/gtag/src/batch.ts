import { later } from "@ownside/core/client";

import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { sinceNavigation } from "./environment.js";
import type { Hit, Transport } from "./transport.js";

const eventLimit = 20;
const byteLimit = 16_384;
const urlLimit = 2048;
const delay = 5000;

/** One event, split by how a batch repeats its parts. */
export interface Entry {
  /** The consent fields of the request as they are now. */
  consent?: () => Query;
  /** The address belongs to a server container, which has its own rules. */
  container?: boolean;
  /** Always repeated. */
  event: Query;
  /** Moved to the URL where most events agree. */
  page: Query;
  /** Equal for all events of a request. */
  request: Query;
  url: string;
}

interface Batch {
  entries: Entry[];
  key: string;
  size: number;
}

const present = (query: Query) =>
  Object.entries(query).flatMap(([name, value]): [string, string][] =>
    value === undefined ? [] : [[name, value]]
  );

/** Choose the values that save the most bytes when they move to the URL. */
export const sharedValues = (pages: readonly Query[]) => {
  const counts = new Map<string, Map<string, number>>();
  for (const [name, value] of pages.flatMap((page) => present(page))) {
    const values = counts.get(name) ?? new Map<string, number>();
    values.set(value, (values.get(value) ?? 0) + 1);
    counts.set(name, values);
  }
  const chosen: Query = {};
  for (const [name, values] of counts) {
    const uses = [...values.values()].reduce((sum, count) => sum + count, 0);
    // A value in the URL would apply to an event that has none.
    if (uses === pages.length) {
      const saving = ([value, count]: [string, number]) =>
        (value.length + name.length + 2) * (count - 1);
      const [best] = [...values].toSorted(
        (left, right) => saving(right) - saving(left)
      );
      chosen[name] = best?.[0];
    }
  }
  return chosen;
};

const withQuery = (url: string, ...parts: (string | false)[]) =>
  `${url}?${parts.filter(Boolean).join("&")}`;

const encodeBatch = (entries: readonly Entry[], count: number) => {
  const [first] = entries;
  const shared = sharedValues(entries.map(({ page }) => page));
  const lines = entries.map(({ event, page }) => {
    const own = Object.fromEntries(
      Object.entries(page).filter(([name, value]) => shared[name] !== value)
    );
    return [encodeQuery(event), encodeQuery(own)].filter(Boolean).join("&");
  });
  return {
    body: lines.join("\r\n"),
    url: withQuery(
      first?.url ?? "",
      encodeQuery(first?.request ?? {}),
      encodeQuery(shared),
      `_s=${count}`
    ),
  };
};

const encodeSingle = (entry: Entry, count: number) => {
  const event = encodeQuery(entry.event);
  const parts = [
    encodeQuery(entry.request),
    encodeQuery(entry.page),
    `_s=${count}`,
  ];
  const url = withQuery(entry.url, ...parts, event);
  return url.length > urlLimit
    ? { body: event, url: withQuery(entry.url, ...parts) }
    : { url };
};

const idle = () => {
  // No timer is running.
};
const elapsed = () => `tfd=${sinceNavigation()}`;
const sizeOf = ({ event, page }: Entry) =>
  encodeQuery(event).length + encodeQuery(page).length + 2;

/** Group hits that share their request fields and send each group after a delay. */
export const batching = (
  signal: AbortSignal,
  transport: Transport,
  cleanAddress?: (address: string) => string
) => {
  let batch: Batch | undefined;
  let count = 0;
  let cancel = idle;
  const claim = () => {
    count += 1;
    return count;
  };
  const send = (
    { body, url }: { body?: string; url: string },
    container = false
  ) => {
    // Server containers answer single events with a stream of instructions.
    const hit: Hit = {
      container,
      method: container && body === undefined ? "GET" : "POST",
      url: `${url}&${elapsed()}${container ? "&richsstsse" : ""}`,
    };
    transport.send(body === undefined ? hit : { ...hit, body });
  };
  /** The visitor may have answered since the hit was described. */
  const cleaned = (entry: Entry): Entry => {
    const { dl, dr } = entry.page;
    return cleanAddress
      ? {
          ...entry,
          page: {
            ...entry.page,
            dl: dl && cleanAddress(dl),
            dr: dr && cleanAddress(dr),
          },
          request: { ...entry.request, ...entry.consent?.() },
        }
      : entry;
  };
  const single = (entry: Entry) =>
    send(encodeSingle(cleaned(entry), claim()), entry.container);
  const take = () => {
    cancel();
    const current = batch;
    batch = undefined;
    return current;
  };
  const sendGroup = (group: Entry[]) => {
    const [first] = group;
    if (first) {
      send(
        group.length === 1
          ? encodeSingle(first, claim())
          : encodeBatch(group, claim()),
        first.container
      );
    }
  };
  const flush = () => {
    const current = take();
    if (!current) {
      return;
    }
    // Consent can split a batch. Keep consecutive requests together in event order.
    let group: Entry[] = [];
    let previous: string | undefined;
    for (const original of current.entries) {
      const entry = cleaned(original);
      const key = encodeQuery(entry.request);
      if (key !== previous && group.length) {
        sendGroup(group);
        group = [];
      }
      previous = key;
      group.push(entry);
    }
    sendGroup(group);
  };
  const fits = (key: string, size: number) =>
    batch?.key === key &&
    batch.entries.length < eventLimit &&
    batch.size + size <= byteLimit;

  return {
    add(entry: Entry, immediate: boolean) {
      if (immediate) {
        flush();
        single(entry);
        return;
      }
      const key = withQuery(entry.url, encodeQuery(entry.request));
      const size = sizeOf(entry);
      if (batch && !fits(key, size)) {
        flush();
      }
      if (size > byteLimit) {
        single(entry);
        return;
      }
      if (!batch) {
        batch = { entries: [], key, size: 0 };
        cancel = later(signal, delay, flush);
      }
      batch.entries.push(entry);
      batch.size += size;
    },
    /** Forget the hits that have not left yet. Returns whether there were any. */
    drop: () => take() !== undefined,
    flush,
    /** A page that returns from the back/forward cache counts from one again. */
    restart() {
      count = 0;
    },
  };
};
export type Batching = ReturnType<typeof batching>;
