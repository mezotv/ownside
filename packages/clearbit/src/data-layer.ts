import type { Fields } from "@ownside/core/values";

/** Entries for Google Tag Manager, or a function that makes them once the page is ready. */
export type DataLayerEntries = Fields[] | (() => Fields[]);
interface Host extends Window {
  dataLayer?: Fields[];
}

export const startDataLayer = (
  signal: AbortSignal,
  entries: () => Fields[]
) => {
  const push = () => {
    const host: Host = window;
    host.dataLayer ||= [];
    for (const entry of entries()) {
      host.dataLayer.push(entry);
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", push, { once: true, signal });
  } else {
    push();
  }
};
