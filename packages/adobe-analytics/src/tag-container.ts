import { isCallable } from "@ownside/core/callable";

import type { Enrolled, NamedMembers } from "./page.js";
import type { Member, Overrides, Tracker } from "./tracker-types.js";

interface QueuedMethod {
  /** Arguments. */
  a?: Member[];
  /** The method. */
  f: string;
  /** The module. */
  m: string;
}
/** The loader of the first Adobe tag manager. It records calls until a tracker exists. */
export interface ContainerLoader extends Enrolled {
  lmq?: { n: string }[];
  ml?: Record<string, NamedMembers>;
  mmq?: QueuedMethod[];
  s?: Tracker;
  tagContainerName?: string;
  tq?: Overrides[];
}

const isLoader = (item: Enrolled | undefined): item is ContainerLoader =>
  item?._c === "s_l";

/** Hand everything that a loader recorded to the tracker that takes over. */
export const connectContainer = (
  tracker: Tracker,
  name: string,
  adopt: (variables: Overrides) => void
) => {
  const loader = tracker._il?.find(
    (item): item is ContainerLoader =>
      isLoader(item) && item.tagContainerName === name
  );
  if (!loader) {
    return;
  }
  // SAFETY: The loader stores variables under the names that the tracker uses.
  adopt(loader as Enrolled & Overrides);
  for (const module of loader.lmq ?? []) {
    tracker.loadModule(module.n);
  }
  for (const [module, members] of Object.entries(loader.ml ?? {})) {
    const target = tracker[module];
    if (target) {
      // Methods of the loader only record calls, so the module keeps its own.
      const kept = Object.entries(members).filter(
        ([, member]) =>
          !(isCallable(member) && String(member).includes("s_c_il"))
      );
      Object.assign(target, Object.fromEntries(kept));
    }
  }
  for (const { a: args = [], f: method, m: module } of loader.mmq ?? []) {
    // SAFETY: The loader stands for a module with the same methods.
    const target = tracker[module] as NamedMembers | undefined;
    const run = target?.[method];
    if (target && isCallable(run)) {
      // SAFETY: The page gave these arguments for this method.
      (run as (...given: Member[]) => void).call(target, ...args);
    }
  }
  for (const variables of loader.tq ?? []) {
    tracker.track(variables);
  }
  loader.s = tracker;
};
