import { later } from "@ownside/core/client";
import { sha256 } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { numberOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readings } from "./device.js";

const prefix = "radar_sn_";
const names = ["sh", "sg", "de", "rs", "ped"] as const;
type Name = keyof typeof readings;
const lifetime = 86_400_000;

const saved = (name: Name) => {
  const entry = parseFields(readStorage("sessionStorage", prefix + name));
  return entry && Date.now() - (numberOf(entry.timestamp) ?? 0) <= lifetime
    ? entry
    : undefined;
};

/** The digests of this tab, as the API expects them. Undefined if there are none. */
export const digestMetadata = () => {
  const found: Fields = {};
  for (const name of names) {
    const entry = saved(name);
    if (entry) {
      found[`${name}_id`] = textOf(entry.hash);
      found[`${name}_compute_time_ms`] = numberOf(entry.compute_time_ms);
    }
  }
  return Object.keys(found).length > 0
    ? btoa(JSON.stringify(found))
    : undefined;
};

/** JSON with sorted keys, so that equal devices give equal text. */
const stable = (value: Value): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stable).join(",")}]`;
  }
  if (Object.prototype.toString.call(value) === "[object Object]") {
    const entries = Object.entries(value ?? {}).toSorted(([left], [right]) =>
      left < right ? -1 : 1
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
};

const whenIdle = (signal: AbortSignal, within: number, task: () => void) => {
  if (!globalThis.requestIdleCallback) {
    later(signal, Math.min(1000, within), task);
    return;
  }
  const request = requestIdleCallback(task, { timeout: within });
  signal.addEventListener("abort", () => cancelIdleCallback(request), {
    once: true,
  });
};

const compute = async (signal: AbortSignal, name: Name) => {
  if (saved(name)) {
    return;
  }
  const started = performance.now();
  try {
    const hash = await sha256(stable(await readings[name].read()));
    if (!signal.aborted) {
      const entry = {
        compute_time_ms: Math.round(performance.now() - started),
        hash,
        timestamp: Date.now(),
      };
      writeStorage("sessionStorage", prefix + name, JSON.stringify(entry));
    }
  } catch {
    // Without a secure context there are no digests.
  }
};
export const computeDigests = (signal: AbortSignal) => {
  for (const name of names) {
    whenIdle(signal, readings[name].within, () => compute(signal, name));
  }
};
export const forgetDigests = () => {
  for (const name of names) {
    writeStorage("sessionStorage", prefix + name, null);
  }
};
