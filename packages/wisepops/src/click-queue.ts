import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  parseValue,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { ClickContext } from "./page.js";

/** A click conversion that happened before the visitor was known. */
export interface PendingClick {
  context: ClickContext;
  count: number;
  goalHash: string;
  revenueCents?: number;
  timestamp: number;
}
const limits = {
  age: 7_200_000,
  bytes: 16_384,
  clicks: 5,
  hash: 32,
  offset: 10_000_000,
  pageviewId: 64,
  url: 2048,
};
const isWhole = (value: Value): value is number =>
  isNumber(value) && Number.isSafeInteger(value) && value >= 0;
const isShort = (value: Value, longest: number): value is string =>
  isText(value) && value.trim() !== "" && value.length <= longest;
const isOffset = (value: Value): value is number =>
  isNumber(value) && Number.isFinite(value) && Math.abs(value) <= limits.offset;

const contextIn = (value: Value): ClickContext | undefined => {
  const fields = fieldsOf(value);
  const { page, pageReferrer, pageviewId, scrollY, scrollYMax, url } = fields;
  const product = fields.productId;
  if (
    !isShort(page, limits.url) ||
    !isShort(url, limits.url) ||
    !isText(pageReferrer) ||
    pageReferrer.length > limits.url ||
    !isOffset(scrollY) ||
    !isOffset(scrollYMax) ||
    (product !== null && !isWhole(product)) ||
    (pageviewId !== undefined && !isShort(pageviewId, limits.pageviewId))
  ) {
    return;
  }
  return {
    page,
    pageReferrer,
    productId: product,
    scrollY,
    scrollYMax,
    url,
    ...(pageviewId === undefined ? undefined : { pageviewId }),
  };
};
const clickIn = (value: Value): PendingClick[] => {
  const { context, count, goalHash, revenueCents, timestamp } = fieldsOf(value);
  const where = contextIn(context);
  const now = Date.now();
  if (
    !where ||
    !isShort(goalHash, limits.hash) ||
    !isWhole(count) ||
    count < 1 ||
    count > limits.clicks ||
    !isWhole(timestamp) ||
    timestamp > now ||
    now - timestamp > limits.age ||
    (revenueCents !== undefined && !isWhole(revenueCents))
  ) {
    return [];
  }
  return [
    {
      context: where,
      count,
      goalHash,
      timestamp,
      ...(revenueCents === undefined ? undefined : { revenueCents }),
    },
  ];
};
const keyOf = ({ context, goalHash, revenueCents }: PendingClick) =>
  JSON.stringify([
    goalHash,
    revenueCents,
    Object.entries(context).toSorted(([left], [right]) =>
      left < right ? -1 : 1
    ),
  ]);
const total = (clicks: PendingClick[]) =>
  clicks.reduce((sum, { count }) => sum + count, 0);
/** Combine equal clicks. Returns nothing when the list would get too long. */
const add = (clicks: PendingClick[], click: PendingClick) => {
  if (total(clicks) + click.count > limits.clicks) {
    return;
  }
  const key = keyOf(click);
  const same = clicks.find((other) => keyOf(other) === key);
  return same
    ? clicks.map((other) =>
        other === same
          ? {
              ...other,
              count: other.count + click.count,
              timestamp: Math.max(other.timestamp, click.timestamp),
            }
          : other
      )
    : [...clicks, click];
};
const sizeOf = (text: string) => new TextEncoder().encode(text).byteLength;

/** Keep up to five early click conversions for the tab. */
export const queueName = (siteId: string) =>
  `wisepops_pending_click_conversions_${siteId}`;
export const createClickQueue = (siteId: string) => {
  const name = queueName(siteId);
  const read = () => {
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(name);
    } catch {
      return;
    }
    if (stored === null || sizeOf(stored) > limits.bytes) {
      return [];
    }
    let clicks: PendingClick[] = [];
    for (const click of listOf(parseValue(stored)).flatMap(clickIn)) {
      clicks = add(clicks, click) ?? clicks;
    }
    return clicks;
  };
  const write = (clicks: PendingClick[]) => {
    const text = JSON.stringify(clicks);
    if (sizeOf(text) > limits.bytes) {
      return false;
    }
    try {
      if (clicks.length) {
        sessionStorage.setItem(name, text);
      } else {
        sessionStorage.removeItem(name);
      }
      return true;
    } catch {
      return false;
    }
  };
  return {
    /** Returns false when the click has to be sent some other way. */
    add(click: PendingClick) {
      const clicks = read();
      const [checked] = clickIn({ ...click });
      const next = clicks && checked && add(clicks, checked);
      return next ? write(next) : false;
    },
    peek: () => read() ?? [],
    /** Remove clicks that the service received. */
    remove(sent: PendingClick[]) {
      const counts = new Map(sent.map((click) => [keyOf(click), click.count]));
      const rest = (read() ?? []).flatMap((click) => {
        const count = click.count - (counts.get(keyOf(click)) ?? 0);
        return count > 0 ? [{ ...click, count }] : [];
      });
      return write(rest);
    },
  };
};
export type ClickQueue = ReturnType<typeof createClickQueue>;
