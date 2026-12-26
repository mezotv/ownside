import { hexId, spanId } from "./clock.js";
import { inspect, isBoolean, isPrimitive } from "./detail.js";
import type { Propagation, SamplingContext } from "./events.js";
import { leadingNumber } from "./numbers.js";

const prefix = "sentry-";
const baggageLimit = 8192;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.trim());
  } catch {
    // A malformed entry from another vendor is not ours to repair.
  }
};

const baggageEntries = (header: string) =>
  header.split(",").flatMap((entry) => {
    const at = entry.indexOf("=");
    const key = at === -1 ? undefined : decode(entry.slice(0, at));
    const value = at === -1 ? undefined : decode(entry.slice(at + 1));
    return key && value ? [{ key, value }] : [];
  });

/** Read the Sentry entries of a baggage header. */
export const readBaggage = (
  header: string | string[] | null | undefined
): SamplingContext | undefined => {
  const entries = [header ?? []]
    .flat()
    .flatMap(baggageEntries)
    .filter(({ key }) => key.startsWith(prefix))
    .map(({ key, value }) => [key.slice(prefix.length), value]);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

export const writeBaggage = (context: SamplingContext | undefined) => {
  let header = "";
  for (const [key, value] of Object.entries(context ?? {})) {
    if (value) {
      const entry = `${encodeURIComponent(`${prefix}${key}`)}=${encodeURIComponent(value)}`;
      const next = header ? `${header},${entry}` : entry;
      header = next.length > baggageLimit ? header : next;
    }
  }
  return header || undefined;
};

export const hasSentryBaggage = (header: string) =>
  header.split(",").some((entry) => entry.trim().startsWith(prefix));

/** Accept a rate from 0 to 1, a boolean, or numeric text. */
export const sampleRateOf = <Rate>(rate: Rate) => {
  const value = inspect(rate);
  if (isBoolean(value)) {
    return Number(value);
  }
  if (!isPrimitive(value) || value === null || value === undefined) {
    return;
  }
  const number = leadingNumber(String(value));
  return number >= 0 && number <= 1 ? number : undefined;
};

const headerPattern =
  /^[ \t]*(?<trace>[0-9a-f]{32})?-?(?<span>[0-9a-f]{16})?-?(?<sampled>[01])?[ \t]*$/u;
export const isTraceHeader = (header: string) => headerPattern.test(header);

/** Keep the sampling decision that the upstream service already made. */
const continuedRand = (
  sampled: boolean | undefined,
  context: SamplingContext | undefined
) => {
  const random = Math.random();
  const given = sampleRateOf(context?.sample_rand);
  const rate = sampleRateOf(context?.sample_rate);
  if (given !== undefined) {
    return given;
  }
  if (!rate || sampled === undefined) {
    return random;
  }
  return sampled ? random * rate : rate + random * (1 - rate);
};

export const continuePropagation = (
  sentryTrace: string | undefined,
  baggage: string | string[] | null | undefined
): Propagation => {
  const parts = headerPattern.exec(sentryTrace || "-")?.groups;
  const context = readBaggage(baggage);
  if (!sentryTrace || !parts?.trace) {
    return { sampleRand: Math.random(), traceId: hexId() };
  }
  const sampled = parts.sampled ? parts.sampled === "1" : undefined;
  const sampleRand = continuedRand(sampled, context);
  return {
    dsc: context ? { ...context, sample_rand: String(sampleRand) } : {},
    parentSpanId: parts.span,
    sampleRand,
    sampled,
    traceId: parts.trace,
  };
};

const flag = (sampled: boolean | undefined) => {
  if (sampled === undefined) {
    return "";
  }
  return sampled ? "-1" : "-0";
};
export const traceHeader = (
  trace: string,
  span = spanId(),
  sampled?: boolean
) => `${trace}-${span}${flag(sampled)}`;
export const traceparent = (
  trace: string,
  span = spanId(),
  sampled?: boolean
) => `00-${trace}-${span}-${sampled ? "01" : "00"}`;
