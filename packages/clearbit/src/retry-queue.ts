import { every, later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, listOf, numberOf, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const area = "localStorage";
const maxItems = 100;
const maxAttempts = 45;
const maxDelay = 360_000;
const reclaimAge = 10_000;
const reclaimWait = 500;
const parts = ["ack", "inProgress", "queue", "reclaimEnd", "reclaimStart"];

interface Entry {
  attemptNumber: number;
  item: Fields;
  time: number;
}
const parseEntry = (value: Value): Entry => {
  const { attemptNumber, item, time } = fieldsOf(value);
  return {
    attemptNumber: numberOf(attemptNumber) ?? 0,
    item: fieldsOf(item),
    time: numberOf(time) ?? 0,
  };
};
const parseQueue = (value: Value) => listOf(value).map(parseEntry);
const plain = ({ attemptNumber, item, time }: Entry): Fields => ({
  attemptNumber,
  item,
  time,
});
const byTime = (first: Entry, second: Entry) => first.time - second.time;
const delayOf = (attempt: number) =>
  Number(Math.min(1000 * 2 ** attempt, maxDelay).toPrecision(1));

const storedKeys = () => {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
};
/** Tabs that keep a queue under this name. */
const owners = (name: string) =>
  storedKeys().flatMap((key) => {
    const [prefix, owner = "", part, ...rest] = key.split(".");
    return prefix === name && part === "ack" && !rest.length ? [owner] : [];
  });
export const forgetQueues = (name: string) => {
  for (const key of storedKeys()) {
    const [prefix, , part = ""] = key.split(".");
    if (prefix === name && parts.includes(part)) {
      writeStorage(area, key, null);
    }
  }
};

/**
 * Keep items in local storage until `send` reports success. Another tab takes
 * over the items of a tab that has closed.
 */
export const startRetryQueue = (
  signal: AbortSignal,
  name: string,
  send: (item: Fields) => Promise<boolean>
) => {
  const id = randomId();
  // Used once the browser refuses to store more.
  let memory: Map<string, Value> | undefined;
  const keyOf = (owner: string, part: string) => `${name}.${owner}.${part}`;
  const read = (part: string, owner = id): Value =>
    memory && owner === id
      ? memory.get(part)
      : parseValue(readStorage(area, keyOf(owner, part)));
  const write = (part: string, value: Value, owner = id) => {
    if (memory && owner === id) {
      memory.set(part, value);
      return;
    }
    if (
      !writeStorage(area, keyOf(owner, part), JSON.stringify(value)) &&
      owner === id
    ) {
      memory = new Map(parts.map((entry) => [entry, read(entry)]));
      for (const entry of parts) {
        writeStorage(area, keyOf(id, entry), null);
      }
      memory.set(part, value);
    }
  };
  let cancelNext: (() => void) | undefined;

  const queue = {
    add(item: Fields, attemptNumber = 0, delay = 0) {
      const entry = { attemptNumber, item, time: Date.now() + delay };
      const waiting = parseQueue(read("queue")).slice(1 - maxItems);
      write("queue", [...waiting, entry].toSorted(byTime).map(plain));
      queue.process();
    },
    async deliver(key: string, { attemptNumber, item }: Entry) {
      const isSent = await send(item);
      const { [key]: own, ...unfinished } = fieldsOf(read("inProgress"));
      // Withdrawing permission has already removed the item.
      if (!own) {
        return;
      }
      write("inProgress", unfinished);
      const attempt = attemptNumber + 1;
      if (!isSent && attempt <= maxAttempts) {
        queue.add(item, attempt, delayOf(attempt));
      }
    },
    process() {
      if (signal.aborted) {
        return;
      }
      cancelNext?.();
      const now = Date.now();
      const entries = parseQueue(read("queue"));
      const due = entries
        .filter(({ time }) => time <= now)
        .map((entry) => ({ entry, key: randomId() }));
      const waiting = entries.filter(({ time }) => time > now);
      write("queue", waiting.map(plain));
      write("inProgress", {
        ...fieldsOf(read("inProgress")),
        ...Object.fromEntries(
          due.map(({ entry, key }) => [key, plain({ ...entry, time: now })])
        ),
      });
      for (const { entry, key } of due) {
        queue.deliver(key, entry);
      }
      const [next] = waiting;
      if (next) {
        cancelNext = later(signal, next.time - now, queue.process);
      }
    },
  };

  const reclaim = (owner: string) => {
    const now = Date.now();
    const taken = [
      ...parseQueue(read("queue", owner)),
      ...Object.values(fieldsOf(read("inProgress", owner))).map(parseEntry),
    ].map(({ item }) => ({ attemptNumber: 0, item, time: now }));
    write(
      "queue",
      [...parseQueue(read("queue")), ...taken].toSorted(byTime).map(plain)
    );
    for (const part of parts) {
      writeStorage(area, keyOf(owner, part), null);
    }
    queue.process();
  };
  // Two tabs can try this at once. The one that wrote last wins.
  const claim = (owner: string) => {
    write("reclaimStart", id, owner);
    write("ack", Date.now(), owner);
    later(signal, reclaimWait, () => {
      if (read("reclaimStart", owner) !== id) {
        return;
      }
      write("reclaimEnd", id, owner);
      later(signal, reclaimWait, () => {
        if (
          read("reclaimEnd", owner) === id &&
          read("reclaimStart", owner) === id
        ) {
          reclaim(owner);
        }
      });
    });
  };
  const acknowledge = () => {
    write("ack", Date.now());
    write("reclaimStart", null);
    write("reclaimEnd", null);
  };
  const checkOthers = () => {
    for (const owner of owners(name)) {
      const seen = numberOf(read("ack", owner)) ?? 0;
      if (owner !== id && Date.now() - seen >= reclaimAge) {
        claim(owner);
      }
    }
  };
  write("inProgress", {});
  write("queue", []);
  acknowledge();
  checkOthers();
  every(signal, 1000, acknowledge);
  every(signal, 3000, checkOthers);
  return {
    add(item: Fields) {
      queue.add(item);
    },
  };
};
