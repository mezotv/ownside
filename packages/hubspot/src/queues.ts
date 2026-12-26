/** Names of the commands in a queue. Entries may also be functions. */
const nameOf = <Entry>(entry: Entry) =>
  Array.isArray(entry) ? String(entry[0]) : undefined;

/** Take the named commands out of a queue, in the order in which they wait. */
export const takeCommands = <Entry>(
  queue: Entry[],
  names: ReadonlySet<string>,
  run: (entry: Entry) => void
) => {
  let index = 0;
  while (index < queue.length) {
    const entry = queue[index];
    if (entry !== undefined && names.has(nameOf(entry) ?? "")) {
      queue.splice(index, 1);
      run(entry);
    } else {
      index += 1;
    }
  }
};
export const takeAll = <Entry>(queue: Entry[], run: (entry: Entry) => void) => {
  while (queue.length > 0) {
    const [entry] = queue.splice(0, 1);
    if (entry !== undefined) {
      run(entry);
    }
  }
};
/** Add entries one by one. The queue of a running script takes one at a time. */
export const pushEach = <Entry>(queue: Entry[], entries: readonly Entry[]) => {
  for (const entry of entries) {
    queue.push(entry);
  }
};
/** Run every later entry at once, until the signal aborts. */
export const follow = <Entry>(
  queue: Entry[],
  run: (entry: Entry) => void,
  signal: AbortSignal
) => {
  if (signal.aborted) {
    return;
  }
  Object.defineProperty(queue, "push", {
    configurable: true,
    value: (entry: Entry) => run(entry),
    writable: true,
  });
  signal.addEventListener(
    "abort",
    () => Reflect.deleteProperty(queue, "push"),
    { once: true }
  );
};
