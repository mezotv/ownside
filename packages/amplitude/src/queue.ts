import type { Value } from "@ownside/core/values";

import type { Amplitude } from "./amplitude.js";
import type { Result } from "./events.js";
import { Identify } from "./identify.js";
import { Revenue } from "./revenue.js";

/** Anything that a page passes to a method before Amplitude starts. */
export type QueuedArgument = Value | object;
type Settled = Result | Result[] | undefined;
interface Started {
  promise?: Promise<Settled>;
}
export interface QueueEntry {
  args: QueuedArgument[];
  name: string;
  resolve?: (result?: Promise<Settled>) => void;
}
/** An object of the snippet that records calls. */
export interface Recorder {
  _q?: QueueEntry[];
}
type Method = (...args: QueuedArgument[]) => Started | undefined;
export type Receiver = Partial<Record<string, Method>>;

/** Repeat recorded calls. A promise of the snippet settles with the promise of the method. */
export const runQueue = (receiver: Receiver, queue: QueueEntry[]) => {
  for (const { args, name, resolve } of queue) {
    const method = receiver[name];
    if (method) {
      const answer = method.call(receiver, ...args);
      resolve?.(answer?.promise);
    }
  }
};

// SAFETY: Recorded calls name methods of the target, and unknown names are skipped.
const receiverOf = (target: Identify | Revenue) =>
  target as Identify & Revenue & Receiver;
const replay = <Target extends Identify | Revenue>(
  value: Target & Recorder,
  create: () => Target
): Target => {
  const queue = value._q;
  if (!queue) {
    return value;
  }
  value._q = [];
  const target = create();
  runQueue(receiverOf(target), queue);
  return target;
};
const readIdentify = (changes: Identify) =>
  replay(changes, () => new Identify());
const readRevenue = (purchase: Revenue) =>
  replay(purchase, () => new Revenue());

/** The methods of one instance as Amplitude exposes them. `current` can change with consent. */
export const createMethods = (current: () => Amplitude) => {
  const track: Amplitude["track"] = (...args) => current().track(...args);
  return {
    _setDiagnosticsSampleRate: (rate: number) =>
      current()._setDiagnosticsSampleRate(rate),
    add: (...args: Parameters<Amplitude["add"]>) => current().add(...args),
    extendSession: () => current().extendSession(),
    flush: () => current().flush(),
    getDeviceId: () => current().getDeviceId(),
    getIdentity: () => current().getIdentity(),
    getOptOut: () => current().getOptOut(),
    getSessionId: () => current().getSessionId(),
    getUserId: () => current().getUserId(),
    groupIdentify: (
      ...[type, name, changes, options]: Parameters<Amplitude["groupIdentify"]>
    ) => current().groupIdentify(type, name, readIdentify(changes), options),
    identify: (...[changes, options]: Parameters<Amplitude["identify"]>) =>
      current().identify(readIdentify(changes), options),
    init: (...args: Parameters<Amplitude["init"]>) => current().init(...args),
    logEvent: track,
    remove: (name: string) => current().remove(name),
    reset: () => current().reset(),
    revenue: (...[purchase, options]: Parameters<Amplitude["revenue"]>) =>
      current().revenue(readRevenue(purchase), options),
    setDeviceId: (id: string) => current().setDeviceId(id),
    setGroup: (...args: Parameters<Amplitude["setGroup"]>) =>
      current().setGroup(...args),
    setIdentity: (...args: Parameters<Amplitude["setIdentity"]>) =>
      current().setIdentity(...args),
    setOptOut: (optOut: boolean) => current().setOptOut(optOut),
    setSessionId: (id?: number) => current().setSessionId(id),
    setTransport: (...args: Parameters<Amplitude["setTransport"]>) =>
      current().setTransport(...args),
    setUserId: (id: string | undefined) => current().setUserId(id),
    track,
  };
};
export type AmplitudeMethods = ReturnType<typeof createMethods>;
