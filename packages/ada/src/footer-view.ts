import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { action } from "./ui.js";
import type { Ui } from "./ui.js";

const link = (url: string, ...content: Child[]) =>
  element(
    "li",
    {},
    element(
      "a",
      { href: url, rel: "noopener noreferrer", target: "_blank" },
      ...content
    )
  );

/** The lines below the message field. */
export const renderFooter = (ui: Ui): Child[] => {
  const { engine, text } = ui;
  const { account } = engine.context;
  const { features, handle, partner, privacy, privacyLink, showBranding } =
    account;
  if (features.freeTierPlan === true) {
    return [];
  }
  const name = encodeURIComponent(handle);
  const items = [
    showBranding
      ? link(
          `https://ada.cx/?utm_source=${name}&utm_medium=referral&ref=${name}`,
          `${text(features.donated_bot === true ? "DONATED_BY" : "POWERED_BY")} `,
          element("strong", {}, "Ada"),
          partner ? ` + ${partner}` : ""
        )
      : undefined,
    privacy && privacyLink
      ? link(privacyLink, text("PRIVACY_POLICY"))
      : undefined,
  ].filter((item) => item !== undefined);
  return items.length > 0
    ? [element("ul", { class: "legal", role: "list" }, ...items)]
    : [];
};

/** Lets the visitor start over when the account wants that. */
export const renderRestart = ({ engine, text }: Ui): Child[] => {
  const { features } = engine.context.account;
  const isShown =
    features.newConversationButton === true &&
    features.freeTierPlan !== true &&
    !engine.state.live;
  return isShown
    ? [
        action(
          {
            className: "button outlined",
            disabled: engine.state.activating,
            onClick: () => engine.reset(),
          },
          text("NEW_CONVERSATION")
        ),
      ]
    : [];
};
