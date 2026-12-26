import { isCallable } from "@ownside/core/callable";

import { objectOf, inspect, isPattern, isString, matches } from "./detail.js";
import type { Detail } from "./detail.js";
import type { Attributes, HttpRequestInfo } from "./events.js";
import type { ClientOptions, IgnoreSpan } from "./options.js";
import { tracingEnabled } from "./options.js";
import type { DropReason } from "./quiet-span.js";
import { sampleRateOf } from "./trace.js";

/** What tracesSampler can base its decision on. */
export interface SamplingInput {
  name: string;
  attributes: Attributes;
  parentSampled?: boolean | undefined;
  parentSampleRate?: number | undefined;
  normalizedRequest?: HttpRequestInfo | undefined;
  /** Follow the parent's decision, or use this rate when there is none. */
  inheritOrSampleWith: (rate: number) => number;
}
export interface Decision {
  sampled: boolean;
  /** Set when a local option chose the rate. */
  rate?: number | undefined;
  dropReason?: DropReason | undefined;
}

const askSampler = (
  sampler: NonNullable<ClientOptions["tracesSampler"]>,
  input: Omit<SamplingInput, "inheritOrSampleWith">
) => {
  try {
    const rate = sampler({
      ...input,
      inheritOrSampleWith: (fallback) =>
        input.parentSampleRate ??
        (input.parentSampled === undefined
          ? fallback
          : Number(input.parentSampled)),
    });
    return { local: true, rate };
  } catch {
    // A failing sampler falls back to the parent's decision or the fixed rate.
  }
};

export const sampleSpan = (
  options: ClientOptions,
  input: Omit<SamplingInput, "inheritOrSampleWith">,
  sampleRand: number
): Decision => {
  if (!tracingEnabled(options)) {
    return { sampled: false };
  }
  let choice: { local: boolean; rate: number | boolean } | undefined;
  if (isCallable(options.tracesSampler)) {
    choice = askSampler(options.tracesSampler, input);
  }
  if (!choice && input.parentSampled !== undefined) {
    choice = { local: false, rate: input.parentSampled };
  }
  if (!choice && options.tracesSampleRate !== undefined) {
    choice = { local: true, rate: options.tracesSampleRate };
  }
  if (!choice) {
    return { dropReason: "callback_error", sampled: false };
  }
  const rate = sampleRateOf(choice.rate);
  return rate === undefined
    ? { sampled: false }
    : {
        rate: choice.local ? rate : undefined,
        sampled: rate > 0 && sampleRand < rate,
      };
};

interface Candidate {
  description?: string | undefined;
  op?: string | undefined;
  attributes?: Attributes | undefined;
}
const sameAttribute = (
  actual: Detail,
  wanted: string | RegExp | number | boolean | (string | number | boolean)[]
) => {
  const pattern = inspect(wanted);
  if (isString(actual) && (isString(pattern) || isPattern(pattern))) {
    return matches(actual, pattern);
  }
  if (Array.isArray(actual) && Array.isArray(wanted)) {
    return (
      actual.length === wanted.length &&
      actual.every((item, index) => item === wanted[index])
    );
  }
  return actual === pattern;
};
const isIgnoredBy = (span: Candidate, rule: IgnoreSpan) => {
  const pattern = inspect(rule);
  if (isString(pattern) || isPattern(pattern)) {
    return (
      Boolean(span.description) && matches(span.description ?? "", pattern)
    );
  }
  const {
    attributes = {},
    name,
    op,
  }: Exclude<IgnoreSpan, string | RegExp> = objectOf(rule);
  const wanted = Object.entries(attributes);
  if (!name && !op && wanted.length === 0) {
    return false;
  }
  return (
    (!name ||
      (Boolean(span.description) && matches(span.description ?? "", name))) &&
    (!op || (Boolean(span.op) && matches(span.op ?? "", op))) &&
    wanted.every(([key, value]) => sameAttribute(span.attributes?.[key], value))
  );
};
export const isIgnoredSpan = (span: Candidate, rules: IgnoreSpan[] = []) =>
  rules.some((rule) => isIgnoredBy(span, rule));
