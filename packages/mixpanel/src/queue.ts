import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

import type { Mixpanel, MixpanelOptions } from "./mixpanel.js";

type Task = (this: Mixpanel) => void;
type Call = [method: string, ...args: Value[]];
/** A call, several chained calls, or a function of the page. */
export type QueueItem = Call | Call[] | Task;
type Method = (...args: Value[]) => Receiver;
type Receiver = Record<string, Method | undefined>;

const instanceMethods = [
  "disable",
  "enable",
  "time_event",
  "track",
  "track_pageview",
  "track_links",
  "track_forms",
  "track_with_groups",
  "add_group",
  "set_group",
  "remove_group",
  "register",
  "register_once",
  "alias",
  "unregister",
  "identify",
  "name_tag",
  "set_config",
  "reset",
  "object_to_tracking",
  "opt_in_tracking",
  "opt_out_tracking",
  "has_opted_in_tracking",
  "has_opted_out_tracking",
  "clear_opt_in_out_tracking",
  "start_batch_senders",
  "stop_batch_senders",
  "start_session_recording",
  "stop_session_recording",
  "add_hook",
  "remove_hook",
] as const;
const peopleMethods = [
  "set",
  "set_once",
  "union",
  "unset",
  "increment",
  "append",
  "remove",
  "track_charge",
  "clear_charges",
  "delete_user",
] as const;
const groupMethods = [
  "set",
  "set_once",
  "union",
  "unset",
  "remove",
  "delete",
] as const;

export type Initialization = [
  token: string,
  options?: MixpanelOptions | undefined,
  name?: string | undefined,
];
type Queued<Names extends readonly string[]> = Record<
  Names[number],
  (...args: Value[]) => void
>;
/** The page snippet: a list that also has the methods of an instance. */
export interface MixpanelQueue
  extends Array<QueueItem>, Partial<Queued<typeof instanceMethods>> {
  __SV?: number;
  _i?: Initialization[];
  get_group?: (...args: Value[]) => Queued<typeof groupMethods>;
  init?: (token: string, options?: MixpanelOptions, name?: string) => void;
  people?: QueueItem[] & Partial<Queued<typeof peopleMethods>>;
}

/** Add the queue methods of Mixpanel's own snippet to a list. */
export const queueMethods = (queue: MixpanelQueue) => {
  for (const name of instanceMethods) {
    queue[name] ??= (...args) => {
      queue.push([name, ...args]);
    };
  }
  const people: NonNullable<MixpanelQueue["people"]> = queue.people ?? [];
  for (const name of peopleMethods) {
    people[name] ??= (...args) => {
      people.push([name, ...args]);
    };
  }
  queue.people = people;
  queue.get_group ??= (...args) => {
    const group: Partial<Queued<typeof groupMethods>> = {};
    for (const name of groupMethods) {
      group[name] = (...rest) => {
        queue.push([
          ["get_group", ...args],
          [name, ...rest],
        ]);
      };
    }
    // SAFETY: The loop added every method.
    return group as Queued<typeof groupMethods>;
  };
  return queue;
};

const isChain = (item: Call | Call[]): item is Call[] => Array.isArray(item[0]);
const invoke = (target: Receiver, [name, ...args]: Call) =>
  // The receiver must stay in place, because the methods use private members.
  target[name]?.(...args) ?? target;

/** Run queued calls. Aliases come first and events last, whatever their order was. */
export const drainQueue = (
  client: Mixpanel,
  target: Mixpanel | Mixpanel["people"],
  items: readonly (QueueItem | undefined)[]
) => {
  // SAFETY: Queue items name public methods. An unknown name does nothing.
  const receiver = target as Mixpanel["people"] & Receiver;
  const aliases: Call[][] = [];
  const events: Call[][] = [];
  const others: Call[][] = [];
  for (const item of items) {
    if (item && isCallable(item)) {
      item.call(client);
    } else if (Array.isArray(item)) {
      if (isChain(item)) {
        events.push(item);
      } else if (item[0] === "alias") {
        aliases.push([item]);
      } else if (item[0].includes("track") && item[0] in target) {
        events.push([item]);
      } else {
        others.push([item]);
      }
    }
  }
  for (const chain of [...aliases, ...others, ...events]) {
    let current: Receiver = receiver;
    for (const call of chain) {
      current = invoke(current, call);
    }
  }
};
