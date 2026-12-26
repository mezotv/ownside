import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { node } from "./dom.js";

const envelope = "hubspot-servicehub-feedback";
export type SendToSurvey = (type: string, payload?: Value) => void;
export interface SurveyFrameOptions {
  address: string;
  /** The name under which the frame speaks. */
  channel: string;
  hear: (type: string, payload: Value) => void;
  id: string;
  /** The page in the frame can hear messages from now on. */
  ready: (send: SendToSurvey) => void;
  signal: AbortSignal;
}

/** Open a page that HubSpot hosts for surveys, and speak with it. */
export const openSurveyFrame = ({
  address,
  channel,
  hear,
  id,
  ready,
  signal,
}: SurveyFrameOptions) => {
  const { origin } = new URL(address);
  const frame = node("iframe", {
    frameborder: 0,
    src: address,
    title: "Submit HubSpot product feedback",
  });
  const parent = node("div", { id, title: "submit hubspot feedback" }, frame);
  if (signal.aborted) {
    return parent;
  }
  let isReady = false;
  const send: SendToSurvey = (messageType, payload = {}) =>
    frame.contentWindow?.postMessage(
      JSON.stringify({
        payload: { channel, payload: { messageType, payload } },
        type: envelope,
      }),
      origin
    );
  window.addEventListener(
    "message",
    (event: MessageEvent<Value>) => {
      if (
        event.origin !== origin ||
        event.source !== frame.contentWindow ||
        !textOf(event.data)
      ) {
        return;
      }
      const message: Fields = parseFields(textOf(event.data)) ?? {};
      const outer = fieldsOf(message.payload);
      if (message.type !== envelope || outer.channel !== channel) {
        return;
      }
      const { messageType, payload } = fieldsOf(outer.payload);
      const type = textOf(messageType) ?? "";
      if (type === "ready" && !isReady) {
        isReady = true;
        ready(send);
      } else if (isReady) {
        hear(type, payload);
      }
    },
    { signal }
  );
  document.body.prepend(parent);
  signal.addEventListener("abort", () => parent.remove(), { once: true });
  return parent;
};
