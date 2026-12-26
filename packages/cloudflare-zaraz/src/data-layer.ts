import type { Fields } from "@ownside/core/values";

export interface DataLayerHost extends Window {
  dataLayer?: Fields[];
}

/** Watch `window.dataLayer`, including what is already in it. */
export const observeDataLayer = (
  signal: AbortSignal,
  onEntry: (entry: Fields, merged: Fields) => void
) => {
  const host: DataLayerHost = window;
  host.dataLayer ??= [];
  const layer = host.dataLayer;
  const existing = [...layer];
  const previous = layer.push;
  const read = (entry: Fields) => {
    const seen = layer.slice(0, layer.indexOf(entry) + 1);
    const merged: Fields = {};
    for (const item of seen) {
      Object.assign(merged, item);
    }
    onEntry(entry, merged);
  };
  const push = (...entries: Fields[]) => {
    const length = previous.apply(layer, entries);
    // Zaraz reads only the first entry of each call.
    const [first] = entries;
    if (first && !signal.aborted) {
      read(first);
    }
    return length;
  };
  Object.defineProperty(layer, "push", {
    configurable: true,
    enumerable: false,
    value: push,
    writable: true,
  });
  signal.addEventListener("abort", () => {
    if (layer.push === push) {
      Reflect.deleteProperty(layer, "push");
      if (layer.push !== previous) {
        layer.push = previous;
      }
    }
  });
  for (const entry of existing) {
    read(entry);
  }
};
