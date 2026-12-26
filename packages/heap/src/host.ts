import type { Fields, Value } from "@ownside/core/values";

import type { HeapGlobal, HeapQueue, ReadyCallback } from "./global.js";

/** Session details of Auryc, a replay product that Heap links to. */
export interface AurycSession {
  isOver?: boolean;
  replayUrl?: string;
  sampled?: boolean;
  sessionId?: string;
  siteId?: string;
}
interface Auryc {
  addUserProperties?: (properties: Fields) => void;
  clearUserCookie?: (all: boolean) => void;
  getSessionMetadata: () => AurycSession;
}
export type ContentsquareCommand = [
  name: string,
  value?: Value | ((context: Value) => void),
];
interface Contentsquare {
  push?: (command: ContentsquareCommand) => Value;
}
interface UserExperience {
  Encryption?: { shouldEncrypt?: (node: Node) => boolean };
  Sensitive?: {
    getSensitiveAttributes?: (element: Element) => { name: string }[];
    isNodeSensitive?: (element: Element) => boolean;
  };
}
interface MessagePort {
  postMessage: (message: Fields) => void;
}
/** Names on the page that Heap shares with other products. */
export interface Host extends Window {
  _lr_surl_cb?: (receive: (url: string) => void) => void;
  _uxa?: Contentsquare;
  auryc?: Auryc;
  CS_TAG_NO_BOOT?: Value;
  heap?: HeapGlobal | HeapQueue | undefined;
  HeapAndroidBridge?: { postMessage: (message: string) => void };
  heapReadyCb?: ReadyCallback[] | undefined;
  UXAnalytics?: UserExperience;
  webkit?: { messageHandlers?: { HeapSwiftBridge?: MessagePort } };
}
