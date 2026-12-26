/** Run tasks once something has happened, or at once when it already has. */
export const latch = () => {
  const waiting: (() => void)[] = [];
  let open = false;
  return {
    get isOpen() {
      return open;
    },
    open() {
      if (open) {
        return;
      }
      open = true;
      for (const task of waiting.splice(0)) {
        task();
      }
    },
    wait(task: () => void) {
      if (open) {
        task();
      } else {
        waiting.push(task);
      }
    },
  };
};
export type Latch = ReturnType<typeof latch>;

/** Send each value to every subscriber. A later subscriber receives the latest value. */
export const channel = <Item>() => {
  const tasks: ((item: Item) => void)[] = [];
  let latest: { item: Item } | undefined;
  return {
    get latest() {
      return latest?.item;
    },
    send(item: Item) {
      latest = { item };
      for (const task of tasks) {
        task(item);
      }
    },
    subscribe(task: (item: Item) => void) {
      tasks.push(task);
      if (latest) {
        task(latest.item);
      }
    },
  };
};
export type Channel<Item> = ReturnType<typeof channel<Item>>;
