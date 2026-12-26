import { element } from "@ownside/widget/dom";

import type { ZendeskLabels } from "./labels.js";
import type { Voice } from "./voice.js";

/** Show the state of a voice call and its controls. */
export const drawCall = (
  call: HTMLElement,
  voice: Voice,
  labels: ZendeskLabels
) => {
  const { status } = voice;
  call.hidden = status === undefined;
  if (!status) {
    call.replaceChildren();
    return;
  }
  const words = {
    asking: labels.callStarting,
    busy: labels.callBusy,
    calling: labels.callStarting,
    connected: labels.callConnected,
    failed: labels.callFailed,
  } as const;
  const mute = element(
    "button",
    { class: "secondary", type: "button" },
    voice.muted ? labels.callUnmute : labels.callMute
  );
  mute.addEventListener("click", voice.mute);
  const end = element(
    "button",
    { class: "secondary", type: "button" },
    status === "busy" || status === "failed" ? labels.close : labels.callEnd
  );
  end.addEventListener("click", voice.end);
  call.replaceChildren(
    element("span", { role: "status" }, words[status]),
    ...(status === "connected" ? [mute] : []),
    end
  );
};
