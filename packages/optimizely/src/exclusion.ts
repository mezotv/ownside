import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { ExclusionRule } from "./project.js";
import type { Runtime } from "./runtime.js";
import { discardEvents } from "./tracker-state.js";
import { flushTracker } from "./tracker.js";

interface Leg {
  address: string | null;
  agent: string | null;
  id: string;
}
export interface Exclusion {
  address: string | undefined;
  hasAddresses: boolean;
  hasAgents: boolean;
  hits: Record<string, number>;
  isEnforced: boolean;
  legs: Leg[];
  stats: {
    evaluated: number;
    matched: number;
    threw: number;
    unresolvedIp: number;
    unusableUa: number;
  };
}

const isOctet = (part: string) =>
  /^\d{1,3}$/u.test(part) &&
  Number(part) < 256 &&
  String(Number(part)) === part;
/** Optimizely compares addresses without their last part. */
const networkOf = (address: string) => {
  const parts = address.split(".");
  return parts.length === 4 && parts.every(isOctet)
    ? [...parts.slice(0, 3), "0"].join(".")
    : undefined;
};
const legsOf = (rule: ExclusionRule, index: number): Leg[] => {
  const id = String(index);
  const agent = rule.user_agent ? rule.user_agent.value.trim() : null;
  if (agent !== null && agent.length < 3) {
    return [];
  }
  if (!rule.ip) {
    return agent === null ? [] : [{ address: null, agent, id }];
  }
  return rule.ip.value
    .split(",")
    .map((address) => address.trim())
    .filter((address) => networkOf(address) === address)
    .map((address) => ({ address, agent, id }));
};

const create = ({ catalog }: Runtime): Exclusion | null => {
  const { enabled, mode, rules = [] } = catalog.trafficExclusion ?? {};
  if (!enabled) {
    return null;
  }
  const legs = rules.flatMap(legsOf);
  return {
    address: undefined,
    hasAddresses: legs.some(({ address }) => address !== null),
    hasAgents: legs.some(({ agent }) => agent !== null),
    hits: {},
    isEnforced: mode === "enforce",
    legs,
    stats: {
      evaluated: 0,
      matched: 0,
      threw: 0,
      unresolvedIp: 0,
      unusableUa: 0,
    },
  };
};
const findLeg = ({ address, legs }: Exclusion) => {
  const agent = navigator.userAgent.toLowerCase();
  const network = networkOf(address ?? "");
  return legs.find(
    (leg) =>
      (leg.agent === null || agent.includes(leg.agent.toLowerCase())) &&
      (leg.address === null || leg.address === network)
  );
};
const recordMatch = ({ hits, stats }: Exclusion, { id }: Leg) => {
  stats.matched += 1;
  hits[id] = (hits[id] ?? 0) + 1;
};

/** Hold events until the address is known, for two seconds at most. */
const resolveAddress = async (runtime: Runtime, exclusion: Exclusion) => {
  const { geography, signal, tracker } = runtime;
  const release = () => {
    if (tracker.internalHold) {
      tracker.internalHold = false;
      flushTracker(runtime);
    }
  };
  tracker.internalHold = true;
  later(signal, 2000, release);
  const { ip } = await geography.promise;
  if (signal.aborted) {
    return;
  }
  exclusion.address = ip;
  const leg = ip && exclusion.isEnforced && findLeg(exclusion);
  if (leg) {
    recordMatch(exclusion, leg);
    // Events that were held for this visitor must not leave the page.
    discardEvents(tracker);
    tracker.previousBatches = [];
    tracker.dirty = true;
    runtime.save("tracker");
  }
  release();
};
const exclusionOf = (runtime: Runtime) => {
  if (runtime.exclusion === undefined) {
    const exclusion = create(runtime);
    runtime.exclusion = exclusion;
    if (exclusion?.hasAddresses) {
      void resolveAddress(runtime, exclusion);
    }
  }
  return runtime.exclusion;
};

/** Whether the project's traffic exclusion rules drop this event. */
export const isExcluded = (runtime: Runtime) => {
  const exclusion = exclusionOf(runtime);
  if (!exclusion?.legs.length) {
    return false;
  }
  const { address, hasAddresses, hasAgents, stats } = exclusion;
  stats.evaluated += 1;
  if (hasAgents && !navigator.userAgent) {
    stats.unusableUa += 1;
  }
  if (hasAddresses && !address) {
    stats.unresolvedIp += 1;
  }
  const leg = findLeg(exclusion);
  if (!leg) {
    return false;
  }
  recordMatch(exclusion, leg);
  return exclusion.isEnforced;
};

export const exclusionStats = (runtime: Runtime): Fields | null => {
  const exclusion = exclusionOf(runtime);
  if (!exclusion) {
    return null;
  }
  const { hits, isEnforced, legs, stats } = exclusion;
  return {
    enabled: true,
    ...stats,
    matchedRules: legs
      .filter(({ id }) => hits[id])
      .map(({ address, agent, id }) => ({
        drops: hits[id],
        id,
        ip: address,
        type: [agent !== null && "ua", address !== null && "ip"]
          .filter(Boolean)
          .join("+"),
        ua: agent,
      })),
    mode: isEnforced ? "enforce" : "monitor",
    perRuleHits: { ...hits },
  };
};
