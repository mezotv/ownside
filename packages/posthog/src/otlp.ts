import { detectSystem } from "./user-agent.js";
import { isFlag, isMissing, isText } from "./values.js";
import type { Loose, Properties, Value } from "./values.js";

/** A value in the JSON form of the OpenTelemetry protocol. */
export type Encoded = Properties;

const mostEntries = 1000;
const mostNodes = 10_000;
const deepest = 20;
const smallest = -(2n ** 63n);
const largest = 2n ** 63n - 1n;
const truncated: Encoded = { stringValue: "[Truncated]" };
const unreadable: Encoded = { stringValue: "[Unserializable]" };

interface Budget {
  nodes: number;
  parents: Set<Value>;
}
interface Listed extends Properties {
  key: string;
  value: Encoded;
}

const encodeInteger = (value: bigint): Encoded =>
  value < smallest || value > largest
    ? { stringValue: String(value) }
    : { intValue: String(value) };
const encodeNumber = (value: number): Encoded => {
  if (!Number.isFinite(value)) {
    return { stringValue: String(value) };
  }
  return Number.isInteger(value)
    ? encodeInteger(BigInt(value))
    : { doubleValue: value };
};
const kindOf = (value: Loose) =>
  Object.prototype.toString.call(value).slice(8, -1);
const isObject = (value: Value): value is Properties | Value[] =>
  value === Object(value);
const encodeSimple = (value: Value): Encoded | undefined => {
  if (isFlag(value)) {
    return { boolValue: value };
  }
  if (isText(value)) {
    return { stringValue: value.toWellFormed() };
  }
  if (value === Number(value) || Number.isNaN(value)) {
    return encodeNumber(Number(value));
  }
  if (kindOf(value).endsWith("Function")) {
    return { stringValue: "[Function]" };
  }
  if (value instanceof Date) {
    return {
      stringValue: Number.isFinite(value.getTime())
        ? value.toISOString()
        : String(value),
    };
  }
  if (!isObject(value)) {
    return kindOf(value) === "BigInt"
      ? encodeInteger(BigInt(String(value)))
      : { stringValue: String(value) };
  }
};
/** Let an object choose its own JSON form, as JSON.stringify does. */
const ownForm = (value: Properties | Value[]): { value: Value } | undefined => {
  if (!("toJSON" in value)) {
    return;
  }
  try {
    // SAFETY: The call fails, and is ignored, when this is not a method.
    const { toJSON } = value as Properties & { toJSON: () => Value };
    return { value: toJSON.call(value) };
  } catch {
    // Encode the fields of the object instead.
  }
};

/** Encoders call each other, because values can contain values. */
const encoder = {
  list(values: Value[], budget: Budget, depth: number) {
    const encoded: Encoded[] = [];
    let index = 0;
    while (index < Math.min(values.length, mostEntries) && budget.nodes > 0) {
      const value = values[index];
      index += 1;
      if (value !== null) {
        encoded.push(encoder.value(value, budget, depth));
      }
    }
    return index < values.length ? [...encoded, truncated] : encoded;
  },
  record(values: Properties, budget: Budget, depth: number) {
    const encoded: Listed[] = [];
    for (const name of Object.keys(values)) {
      if (encoded.length >= mostEntries || budget.nodes <= 0) {
        break;
      }
      const key = name.toWellFormed();
      try {
        const value = values[name];
        if (key && !isMissing(value)) {
          encoded.push({ key, value: encoder.value(value, budget, depth) });
        }
      } catch {
        encoded.push({ key, value: unreadable });
      }
    }
    return encoded;
  },
  value(value: Value, budget: Budget, depth: number): Encoded {
    if (budget.nodes <= 0) {
      return truncated;
    }
    budget.nodes -= 1;
    const simple = encodeSimple(value);
    if (simple || !isObject(value)) {
      return simple ?? truncated;
    }
    if (budget.parents.has(value)) {
      return { stringValue: "[Circular]" };
    }
    if (depth >= deepest) {
      return truncated;
    }
    budget.parents.add(value);
    try {
      const own = ownForm(value);
      if (own) {
        return encoder.value(own.value, budget, depth + 1);
      }
      return Array.isArray(value)
        ? { arrayValue: { values: encoder.list(value, budget, depth + 1) } }
        : { kvlistValue: { values: encoder.record(value, budget, depth + 1) } };
    } finally {
      budget.parents.delete(value);
    }
  },
};

/** Encode attributes as OpenTelemetry's list of keys and values. */
export const encodeAttributes = (values: Properties): Listed[] =>
  encoder.record(values, { nodes: mostNodes, parents: new Set() }, 0);

/** OpenTelemetry counts time in nanoseconds, which need more digits than a number has. */
export const nanoseconds = (time: number) => `${time}000000`;

export interface ServiceOptions {
  serviceName?: string | undefined;
  serviceVersion?: string | undefined;
  environment?: string | undefined;
  resourceAttributes?: Properties | undefined;
}
const wellKnown = [
  "service.name",
  "deployment.environment",
  "service.version",
  "telemetry.sdk.name",
  "telemetry.sdk.version",
];

export const systemAttributes = (agent = navigator.userAgent): Properties => {
  const [name, version] = detectSystem(agent);
  return {
    ...(name && { "os.name": name === "Mac OS X" ? "macOS" : name }),
    ...(version && { "os.version": version }),
  };
};
/** Describe the service that sends the data. */
export const describeService = (
  {
    environment,
    resourceAttributes,
    serviceName,
    serviceVersion,
  }: ServiceOptions,
  library: { name: string; version: string }
) => {
  const given = { ...resourceAttributes };
  const stage = given["deployment.environment"] ?? environment;
  const version = given["service.version"] ?? serviceVersion;
  const values: Properties = {
    ...given,
    "service.name": given["service.name"] || serviceName || "unknown_service",
    ...(stage ? { "deployment.environment": stage } : undefined),
    ...(version ? { "service.version": version } : undefined),
    "telemetry.sdk.name": library.name,
    "telemetry.sdk.version": library.version,
  };
  const own = Object.entries(values).filter(
    ([name]) => !wellKnown.includes(name)
  );
  const known = wellKnown
    .filter((name) => name in values)
    .map((name) => [name, values[name]]);
  return {
    attributes: [
      ...encodeAttributes(Object.fromEntries(own)),
      ...encodeAttributes(Object.fromEntries(known)),
    ],
  };
};

export type Outcome = "accepted" | "refused" | "retry" | "too-large";
export const outcomeOf = (status: number): Outcome => {
  if (status >= 200 && status < 300) {
    return "accepted";
  }
  if (status === 413) {
    return "too-large";
  }
  return status === 0 || status === 408 || status === 429 || status >= 500
    ? "retry"
    : "refused";
};
/** Wait longer after every failure in a row, with a random part. */
export const retryWait = (interval: number, failures: number) => {
  if (failures === 0) {
    return interval;
  }
  const grown = interval * 2 ** Math.min(failures - 1, 6);
  return Math.round(
    Math.min(grown, Math.max(30_000, interval)) * (0.75 + Math.random() / 2)
  );
};
