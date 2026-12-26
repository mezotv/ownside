import type { Bus } from "./bus.js";
import type { LuckyOrangeHosts } from "./hosts.js";
import type { Queue } from "./queue.js";
import type { Settings } from "./settings.js";
import type { Socket } from "./socket.js";
import type { Cookies } from "./store.js";

/** What every part of the tag shares while the visitor consents. */
export interface Context {
  bus: Bus;
  cookies: Cookies;
  hosts: LuckyOrangeHosts;
  queue: Queue;
  settings: Settings;
  /** Aborts when consent ends or the client is disposed. */
  signal: AbortSignal;
  socket: Socket;
}
