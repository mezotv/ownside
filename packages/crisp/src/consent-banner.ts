import { openBanner } from "@ownside/widget/banner";
import { element } from "@ownside/widget/dom";
import type { WidgetHost } from "@ownside/widget/host";

import type { CrispLabels } from "./labels.js";

const button = (label: string, className: string, onSelect: () => void) => {
  const node = element("button", { class: className, type: "button" }, label);
  node.addEventListener("click", onSelect);
  return node;
};

interface Shown {
  banner?: ReturnType<typeof openBanner>;
}

/** Ask before an operator sees the page, or show that one is watching. */
export const askConsent = (
  host: WidgetHost,
  labels: CrispLabels,
  picture: string,
  answer: ((accepted: boolean) => void) | undefined,
  stop?: () => void
) => {
  const label = answer ? labels.browsingRequest : labels.browsingActive;
  const shown: Shown = {};
  const decide = (accepted: boolean) => {
    shown.banner?.dispose();
    answer?.(accepted);
  };
  const actions = answer
    ? [
        button(labels.accept, "primary", () => decide(true)),
        button(labels.decline, "secondary", () => decide(false)),
      ]
    : [button(labels.stop, "secondary", () => stop?.())];
  const banner = openBanner(
    host,
    element(
      "div",
      {},
      element("img", { alt: "", class: "avatar", src: picture }),
      ` ${label} `,
      ...actions
    ),
    {
      dismissible: false,
      label,
    }
  );
  shown.banner = banner;
  return banner.dispose;
};
