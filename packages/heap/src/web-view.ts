import { isFields, isText, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import type { Host } from "./host.js";
import { sessionLength } from "./limits.js";

const isNumeric = (value: Value) =>
  isText(value) && !Number.isNaN(Number(value));
/** The visitor of the mobile app that shows this page. The app sets the cookie. */
export const webViewVisitor = ({ cookies, envId }: Engine) => {
  const value = cookies.get(`_hp2_wv_id.${envId}`);
  if (
    !isFields(value) ||
    !isNumeric(value.sessionId) ||
    !isNumeric(value.userId)
  ) {
    return;
  }
  return {
    identity: textOf(value.identity),
    sessionId: value.sessionId,
    userId: value.userId,
  };
};
/** Tell the app that its session goes on. */
export const extendAppSession = (engine: Engine) => {
  if (!webViewVisitor(engine)) {
    return;
  }
  const host: Host = window;
  const message = {
    expirationDate: Date.now() + sessionLength,
    sessionId: engine.visitor.sessionId,
    type: "heapjs-extend-session",
  };
  // The app reads text, so keep the order of the members that Heap sends.
  const members = (["type", "sessionId", "expirationDate"] as const).map(
    (name) => [name, message[name]]
  );
  host.HeapAndroidBridge?.postMessage(
    JSON.stringify(Object.fromEntries(members))
  );
  host.webkit?.messageHandlers?.HeapSwiftBridge?.postMessage(message);
};
