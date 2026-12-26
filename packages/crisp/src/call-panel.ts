import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { WidgetHost } from "@ownside/widget/host";

import type { Call, CallStage } from "./call.js";
import type { CrispLabels } from "./labels.js";

const control = (label: string, onSelect: () => void) => {
  const button = element(
    "button",
    { class: "secondary", type: "button" },
    label
  );
  button.addEventListener("click", onSelect);
  return button;
};

const toggle = (
  label: string,
  pressed: boolean,
  change: () => boolean | Promise<boolean>
) => {
  const button = control(label, async () => {
    button.setAttribute("aria-pressed", String(await change()));
  });
  button.setAttribute("aria-pressed", String(pressed));
  return button;
};

/** Controls and video for one call. */
export const createCallPanel = (
  host: WidgetHost,
  labels: CrispLabels,
  call: () => Call | undefined,
  picture: (user: Fields, size: number) => string
) => {
  const status = element("p", { role: "status" });
  const remote = element("video", { autoplay: true, playsinline: true });
  const local = element("video", { autoplay: true, playsinline: true });
  local.muted = true;
  const face = element("img", { alt: "", class: "avatar", hidden: true });
  const controls = element("div", { class: "actions" });
  const node = element(
    "section",
    { "aria-label": labels.callActive, class: "surface", hidden: true },
    face,
    status,
    remote,
    local,
    controls
  );
  Object.assign(node.style, {
    left: "20px",
    maxWidth: "min(360px, calc(100vw - 40px))",
    padding: "16px",
    position: "fixed",
    top: "20px",
    zIndex: "var(--ownside-layer)",
  });
  remote.style.width = "100%";
  local.style.width = "30%";
  host.root.append(node);

  const hangUp = () => control(labels.hangUp, () => call()?.stop());
  const clear = () => {
    remote.srcObject = null;
    local.srcObject = null;
  };
  return {
    dispose() {
      clear();
      node.remove();
    },
    setMedia(side: "local" | "remote", media: MediaStream) {
      (side === "local" ? local : remote).srcObject = media;
    },
    setStage(stage: CallStage, name: string) {
      node.hidden = stage === "ended";
      const prefix = name ? `${name}: ` : "";
      const texts: Record<CallStage, string> = {
        active: labels.callActive,
        connecting: labels.connecting,
        ended: "",
        error: labels.callFailed,
        ringing: labels.callRequest,
      };
      status.textContent = prefix + texts[stage];
      const video = stage !== "ended" && Boolean(call()?.video);
      remote.hidden = stage === "ringing" || stage === "error";
      local.hidden = !video || stage === "ringing" || stage === "error";
      const caller = call();
      // The first stage shows a small picture and an audio call a large one.
      const pictured = stage === "ringing" || (stage !== "ended" && !video);
      face.hidden = !pictured;
      if (caller && pictured) {
        face.src = picture(caller.user, stage === "ringing" ? 160 : 480);
      }
      if (stage === "ended") {
        clear();
        controls.replaceChildren();
      } else if (stage === "ringing") {
        controls.replaceChildren(
          control(labels.accept, () => call()?.accept()),
          control(labels.decline, () => call()?.decline())
        );
      } else if (stage === "active") {
        controls.replaceChildren(
          toggle(
            labels.microphone,
            true,
            () => call()?.toggleMicrophone() ?? false
          ),
          ...(video
            ? [
                toggle(
                  labels.camera,
                  true,
                  () => call()?.toggleCamera() ?? false
                ),
              ]
            : []),
          toggle(
            labels.screen,
            false,
            async () => (await call()?.toggleScreen()) ?? false
          ),
          hangUp()
        );
      } else {
        controls.replaceChildren(hangUp());
      }
    },
  };
};
