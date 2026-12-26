import { element } from "@ownside/widget/dom";

import type { Handlers } from "./actions.js";
import type { Campaigns } from "./campaigns.js";

/** Show the messages of a campaign beside the launcher. */
export const drawOffers = (
  offers: HTMLElement,
  { active }: Campaigns,
  handlers: Handlers,
  { closeLabel, covered }: { closeLabel: string; covered: boolean }
) => {
  offers.hidden = !active || covered;
  if (!active || offers.hidden) {
    offers.replaceChildren();
    return;
  }
  if (offers.dataset.id === active.id && offers.childElementCount) {
    return;
  }
  offers.dataset.id = active.id;
  const close = element(
    "button",
    { class: "close", type: "button" },
    closeLabel
  );
  close.addEventListener("click", handlers.onDismissOffer);
  offers.replaceChildren(
    close,
    ...active.messages.map((message) => {
      const button = element(
        "button",
        { class: "offer surface enter", type: "button" },
        message.name ? element("strong", {}, message.name) : null,
        element("span", {}, message.text)
      );
      button.addEventListener("click", () => handlers.onOffer(message.id));
      return button;
    })
  );
};
