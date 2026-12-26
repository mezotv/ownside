import type { Context } from "./context.js";
import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { sinceNavigation } from "./environment.js";

export interface PendingVisit {
  account?: string | undefined;
  /** The event is the first of its page. */
  first: boolean;
  query: Query;
  /** Accounts of the same script share their requests. */
  script: string;
  send: (query: Query) => void;
}

const timing = () => ({ tfd: sinceNavigation(), tft: `${Date.now()}` });

/** Join visits that differ only in their account, once the current task is over. */
const createQueue = () => {
  const waiting: PendingVisit[] = [];
  const flush = () => {
    const groups = new Map<string, PendingVisit[]>();
    for (const visit of waiting.splice(0)) {
      const key = `${visit.script}?${encodeQuery(visit.query)}`;
      groups.set(key, [...(groups.get(key) ?? []), visit]);
    }
    for (const visits of groups.values()) {
      const accounts = new Set(visits.flatMap(({ account }) => account ?? []));
      const [account] = accounts;
      const [leader] = visits;
      leader?.send({
        ...leader.query,
        ...timing(),
        apvc: visits.some(({ first }) => first) ? "1" : "0",
        tid: account,
        tids: account && [...accounts].join("~"),
      });
    }
  };
  return {
    add(visit: PendingVisit) {
      waiting.push(visit);
      if (waiting.length === 1) {
        queueMicrotask(flush);
      }
    },
    flush,
  };
};

const queues = new WeakMap<Context, ReturnType<typeof createQueue>>();
export const visitQueue = (context: Context) => {
  const queue = queues.get(context) ?? createQueue();
  queues.set(context, queue);
  return queue;
};
