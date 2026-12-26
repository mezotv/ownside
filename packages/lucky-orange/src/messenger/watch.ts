/** Tell the views once, after all changes of one task. */
export const createWatch = (signal: AbortSignal) => {
  const tasks = new Set<() => void>();
  let isScheduled = false;
  const run = () => {
    isScheduled = false;
    if (signal.aborted) {
      return;
    }
    for (const task of tasks) {
      task();
    }
  };
  return {
    changed() {
      if (!isScheduled) {
        isScheduled = true;
        queueMicrotask(run);
      }
    },
    /** Run now and after each change until the returned function is called. */
    watch(task: () => void) {
      tasks.add(task);
      task();
      return () => {
        tasks.delete(task);
      };
    },
  };
};
export type Watch = ReturnType<typeof createWatch>;

/** Call a task with the new and the previous value when the value differs. */
export const onChange = <Item>(
  initial: Item,
  task: (value: Item, previous: Item) => void
) => {
  let previous = initial;
  return (value: Item) => {
    if (value !== previous) {
      const before = previous;
      previous = value;
      task(value, before);
    }
  };
};
