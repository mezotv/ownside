import type { Fields } from "@ownside/core/values";
import { isText } from "@ownside/core/values";

import { longestBody, longestField, longestUrlData } from "./deliver.js";
import { squeeze } from "./squeeze.js";

/** How much smaller events get, for one, two and more of them together. */
const ratios = [2.5, 3.75, 5];
const estimate = (bytes: number, count: number) =>
  Math.ceil(bytes / (ratios[count - 1] ?? 5));
const sizeOf = (event: Fields) => {
  event.bytes ??= JSON.stringify(event).length;
  return Number(event.bytes);
};
interface Limits {
  lower: number;
  overhead: number;
  upper: number;
}
const splitPoint = (events: Fields[], limits: Limits) => {
  const fits = (bytes: number, count: number, limit: number) =>
    estimate(bytes, count) + limits.overhead <= limit;
  let total = 0;
  let split: number | undefined;
  for (const [index, event] of events.entries()) {
    const bytes = sizeOf(event);
    if (fits(bytes, 1, limits.lower)) {
      if (index > 0) {
        return index;
      }
      break;
    }
    if (!fits(total + bytes, index + 1, limits.upper)) {
      return index;
    }
    total += bytes;
    split = index + 1;
  }
  if (split === events.length) {
    return -1;
  }
  total = 0;
  for (const [index, event] of events.entries()) {
    total += sizeOf(event);
    if (!fits(total, index + 1, limits.lower)) {
      return index;
    }
  }
  return -1;
};
/** Take full packages from a list and leave the rest, which still has room. */
export const takePackages = (events: Fields[], limits: Limits) => {
  const packages: Fields[][] = [];
  for (
    let split = splitPoint(events, limits);
    split >= 0 && events.length > 0;
    split = splitPoint(events, limits)
  ) {
    packages.push(events.splice(0, Math.max(split, 1)));
  }
  return packages;
};
export const limitsFor = (postOnly: boolean, overhead: number): Limits => ({
  lower: postOnly ? longestBody : longestUrlData,
  overhead,
  upper: longestBody,
});

interface Packed {
  events: Fields[];
  jzb: string;
}
/** Compress events. Halve a package that is too long, and shorten a single event. */
export const pack = (
  events: Fields[],
  shorten: readonly string[] = []
): Packed[] => {
  const jzb = squeeze(events);
  if (jzb.length <= longestBody) {
    return [{ events, jzb }];
  }
  const [first] = events;
  if (events.length > 1) {
    const middle = Math.ceil(events.length / 2);
    return [
      ...pack(events.slice(0, middle), shorten),
      ...pack(events.slice(middle), shorten),
    ];
  }
  const long = shorten.filter((name) => {
    const value = first?.[name];
    return isText(value) && value.length > longestField;
  });
  if (!first || long.length === 0) {
    return [];
  }
  const shorter = {
    ...first,
    ...Object.fromEntries(
      long.map((name) => [name, String(first[name]).slice(0, longestField)])
    ),
  };
  return pack([shorter]);
};
