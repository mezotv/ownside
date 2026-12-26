import { every, later } from "@ownside/core/client";

const interval = 200;
const longestWait = 3000;
/** Return a value that Heap knows, or pass it on as soon as Heap knows it. */
export const lookUp = <Item>(
  signal: AbortSignal,
  isKnown: () => boolean,
  read: () => Item,
  receive?: (value: Item) => void
) => {
  if (isKnown()) {
    const value = read();
    receive?.(value);
    return value;
  }
  if (receive) {
    const cancel = every(signal, interval, () => {
      if (isKnown()) {
        cancel();
        receive(read());
      }
    });
    later(signal, longestWait, cancel);
  }
  return null;
};
