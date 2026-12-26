import { isCallable } from "@ownside/core/callable";

import type { PostHog } from "./client.js";
import type { InitOptions } from "./options.js";
import type { Value } from "./values.js";

/** Arguments that a page queued. PostHog's snippet records them without types. */
export type Argument = Value | ((...values: never[]) => void);
export type Call = [name: string, ...values: Argument[]];
type Task = (this: PostHog) => void;
export type Entry = Call | Call[] | Task | null | undefined;
export type Start = [
  token: string,
  options?: InitOptions | null,
  name?: string | null,
];

/** The array that PostHog's snippet leaves on the page. */
export interface Stub extends Iterable<Entry> {
  _i?: Start[];
  people?: Stub;
}

type Target = PostHog | PostHog["people"];
/** The client, or what a queued call returned. */
interface Instance {
  valueOf: () => object;
}
type Method = (this: Instance, ...values: Argument[]) => Instance | undefined;

const openMethods = (target: Instance) =>
  // SAFETY: Snippets name methods with text. The caller rejects other members.
  target as Instance & Partial<Record<string, Method>>;
const isChain = (entry: Call | Call[]): entry is Call[] =>
  Array.isArray(entry[0]);

const invoke = (target: Instance | undefined, [name, ...values]: Call) => {
  const method = target && openMethods(target)[name];
  if (!method || !isCallable(method)) {
    throw new TypeError(`PostHog has no method named ${name}`);
  }
  return method.apply(target, values);
};
const runCall = (target: Target, entry: Call | Call[]) => {
  if (!isChain(entry)) {
    invoke(target, entry);
    return;
  }
  let current: Instance | undefined = target;
  for (const step of entry) {
    current = invoke(current, step);
  }
};
const attempt = (task: () => void) => {
  try {
    task();
  } catch (error) {
    console.error("[PostHog]", "A queued call failed", String(error));
  }
};

const rankOf = (entry: Call | Call[]) => {
  if (isChain(entry)) {
    return 2;
  }
  const [name] = entry;
  if (name === "alias") {
    return 0;
  }
  return name.includes("capture") ? 2 : 1;
};

/** Run queued calls. Identity and options apply before any event is captured. */
export const runCalls = (
  client: PostHog,
  entries: Iterable<Entry>,
  target: Target = client
) => {
  const calls: (Call | Call[])[] = [];
  for (const entry of entries) {
    if (Array.isArray(entry)) {
      calls.push(entry);
    } else if (entry) {
      attempt(() => entry.call(client));
    }
  }
  const ordered = calls.toSorted(
    (first, second) => rankOf(first) - rankOf(second)
  );
  for (const call of ordered) {
    attempt(() => runCall(target, call));
  }
};

const drain = (client: PostHog, stub: Stub) => {
  if (stub.people) {
    runCalls(client, stub.people, client.people);
  }
  runCalls(client, stub);
};

/** A named client keeps its queue on the stub, under its own name. */
const queueFor = (stub: Stub, name: string | null | undefined) => {
  // SAFETY: The snippet adds one queue for each named client.
  const named = stub as Stub & Record<string, Stub | undefined>;
  const queue = name ? named[name] : undefined;
  return Array.isArray(queue) ? queue : stub;
};

/** Start every client that the snippet asked for, then run what the page queued. */
export const drainStub = (client: PostHog, stub: Stub) => {
  const drained = new Set<Stub>();
  for (const [token, options, name] of stub._i ?? []) {
    const started = client.init(token, options ?? {}, name ?? undefined);
    const queue = queueFor(stub, name);
    if (started.__loaded && !drained.has(queue)) {
      drained.add(queue);
      drain(started, queue);
    }
  }
  if (!client.__loaded) {
    client.onFirstInit(() => drain(client, stub));
  }
};
