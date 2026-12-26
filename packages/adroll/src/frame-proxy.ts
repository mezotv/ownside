import { fieldsOf, isText, parseFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { PlatformCallback, TcfApi } from "./platform.js";

const locator = "__tcfapiLocator";

/** Find the nearest frame, from this one up, whose consent platform answers messages. */
const platformFrame = (): Window | undefined => {
  let frame: Window = window;
  for (;;) {
    try {
      if (locator in frame.frames) {
        return frame;
      }
    } catch {
      // A frame of another origin does not show its names.
    }
    if (frame === window.top) {
      return undefined;
    }
    frame = frame.parent;
  }
};

/** Call the TCF platform of a parent frame through messages. */
export const createFrameProxy = (signal: AbortSignal): TcfApi | undefined => {
  const frame = platformFrame();
  if (!frame) {
    return undefined;
  }
  const callbacks = new Map<string, PlatformCallback>();
  window.addEventListener(
    "message",
    ({ data, source }: MessageEvent<Value>) => {
      if (source !== frame) {
        return;
      }
      const message = isText(data) ? parseFields(data) : fieldsOf(data);
      const { callId, returnValue, success } = fieldsOf(
        message?.__tcfapiReturn
      );
      callbacks.get(String(callId))?.(returnValue, success === true);
    },
    { signal }
  );
  return (command, version, callback, parameter) => {
    const callId = String(Math.random());
    callbacks.set(callId, callback);
    // The call is wrapped as TCF v2 describes. AdRoll's script sends it without the
    // wrapper, so platforms that follow the standard do not answer it.
    const call = { callId, command, parameter, version };
    frame.postMessage(JSON.stringify({ ...call, __tcfapiCall: call }), "*");
  };
};
