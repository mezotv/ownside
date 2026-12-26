import { element } from "@ownside/widget/dom";

import { action, createSlot, setText } from "./ui.js";
import type { Ui } from "./ui.js";

const shownFor = 5000;

/** Short notices that go away by themselves. Errors about files stay until they are closed. */
export const createToast = (ui: Ui) => {
  const { engine, refresh, scope, text } = ui;
  const { state } = engine;
  const spoken = element("span", { class: "sr" });
  const region = element("div", { class: "toasts" });
  const showRegion = createSlot(region);
  let last: object | undefined;
  let stop: (() => boolean) | undefined;
  const close = () => {
    state.attachmentError = undefined;
    engine.extras.closeToast();
    refresh();
  };
  return {
    nodes: [spoken, region],
    update() {
      const notice = state.attachmentError ?? state.toast;
      const label = notice ? text(notice.key, notice.values) : "";
      if (notice !== last) {
        last = notice;
        stop?.();
        stop = notice && scope.timeout(close, shownFor);
      }
      setText(spoken, label);
      showRegion(label, () =>
        label
          ? [
              element(
                "div",
                { "aria-label": "1 notification.", role: "region" },
                element(
                  "ol",
                  { role: "list" },
                  element(
                    "li",
                    {},
                    element(
                      "div",
                      {
                        "aria-label": label,
                        class: "toast",
                        role: "alertdialog",
                      },
                      element("span", { class: "toast-text" }, label),
                      action({
                        className: "round",
                        icon: "close",
                        label: text("CLOSE"),
                        onClick: close,
                      })
                    )
                  )
                )
              ),
            ]
          : []
      );
    },
  };
};
