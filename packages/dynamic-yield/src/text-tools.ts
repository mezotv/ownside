import { sha256Hex } from "@ownside/core/digests";
import { isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import {
  isChrome,
  isFirefox,
  isOpera,
  isSafari,
  isUnknownBrowser,
} from "./detect.js";
import { murmur, randomText, wordHash } from "./hashes.js";
import { number } from "./matchers.js";
import {
  pageAddress,
  queryValue,
  withoutHash,
  withoutProtocol,
  withoutQuery,
  withoutSlash,
} from "./urls.js";

export const byteLength = (text: string) =>
  new TextEncoder().encode(text).length;

/** The original gives back anything that is not text as it is. */
const onText =
  (change: (text: string) => string) =>
  <Item extends Value>(value: Item) =>
    isText(value) ? change(value) : value;
const isUrlContains = (part = "", address = "") =>
  (address || location.href).toLowerCase().includes(part.toLowerCase());
const removeHttp = onText(withoutProtocol);
const trimTrailingSlash = onText(withoutSlash);

export const stringTools = {
  getSizeInBytes: byteLength,
  getUrlParam: queryValue,
  isN: (value: Value) => Number.isFinite(number(value)),
  isUrlContains,
  removeHttp,
  toLower: (value: Value) =>
    value === null || value === undefined
      ? undefined
      : String(value).toLowerCase(),
  trimTrailingSlashes: trimTrailingSlash,
};
export const urlTools = {
  addTrailingSlashToDomain: (address: string) =>
    address === location.origin ? `${address}/` : address,
  getCurrentLocation: pageAddress,
  getUrlParam: queryValue,
  isUrlContains,
  /** The values stay as they are written in the address. */
  parseQuery: (address?: string) =>
    Object.fromEntries(
      [
        ...(address ?? "").matchAll(/(?<name>[^&=?]+)(?:=(?<value>[^&]*))?/gu),
      ].map(({ groups }) => [String(groups?.name), groups?.value])
    ),
  removeHash: onText(withoutHash),
  removeHttp,
  removeQueryParams: onText(withoutQuery),
  trimTrailingSlash,
};
export const hashTools = {
  generateRandomHash: randomText,
  hashCode: wordHash,
  murmurhash3_32_gc: (text: Value, seed = 0) => murmur(String(text), seed),
  sha256: sha256Hex,
};
/** One hash for a list of items, in the order of their ids. */
export const generateHash = (items: { id: number | string }[]) => {
  const ids = items.map(({ id }) => id);
  ids.sort((left, right) => {
    if (left === right) {
      return 0;
    }
    return left < right ? -1 : 1;
  });
  return String(wordHash(ids.map((id) => `${id}:`).join("")));
};
export const agentTools = {
  isChrome,
  isFacebookWebView: (agent: string) => /fbav/iu.test(agent),
  isFirefox,
  isOldBrowser: () => /msie [0-8]\b/iu.test(navigator.userAgent),
  isOpera,
  isSafari,
  isUnknown: isUnknownBrowser,
};

const half = 4_294_967_296n;
/** The parts that a visitor id of 64 bits is made of. */
const partsOf = (id: string) => {
  const whole = BigInt(id);
  const low = BigInt.asUintN(32, whole);
  const high = (whole - low) / half;
  return {
    cycle: Number(BigInt.asUintN(32, high) / 1_048_576n),
    highBytes: Number(high),
    id,
    lowBytes: Number(low),
    machineId: Number(BigInt.asUintN(8, high)),
    timestamp: Number(low),
  };
};
export const createVisitorIds = (getDyid: () => string) => {
  let last: ReturnType<typeof partsOf> | null = null;
  const parseDYID = (id: string) => {
    if (!id) {
      return null;
    }
    last = partsOf(id);
    return last;
  };
  return {
    getDyid,
    parseDYID,
    /** The parts of the id that was read last, or of the visitor's own. */
    get struct() {
      return last ?? parseDYID(getDyid());
    },
  };
};

/** Remember what a function returned until `purge()`. */
export const memoTools = {
  sync<Result>(
    task: () => Result,
    { purgeImmediately = false }: { purgeImmediately?: boolean } = {}
  ) {
    let kept: { result: Result } | undefined;
    const purge = () => {
      kept = undefined;
    };
    const read = () => {
      if (!kept) {
        kept = { result: task() };
        if (purgeImmediately) {
          queueMicrotask(purge);
        }
      }
      return kept.result;
    };
    return Object.assign(read, { purge });
  },
};
