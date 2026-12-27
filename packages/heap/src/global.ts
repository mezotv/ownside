import type { createHeapApi } from "./api.js";
import type { HeapOptions, HeapServerConfig } from "./settings.js";

/** A call that the snippet recorded before Heap was there. */
export interface ReadyCallback {
  fn: () => void;
  name: string;
}
/** `window.heap` as the snippet leaves it. */
export interface HeapQueue {
  appid?: string;
  clientConfig?: HeapOptions;
  envId?: string;
  serverConfig?: HeapServerConfig;
}
export type HeapGlobal = ReturnType<typeof createHeapApi>["heap"];
