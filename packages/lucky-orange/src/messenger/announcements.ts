import { fieldsOf, textOf } from "@ownside/core/values";

import type { Campaign } from "./campaigns.js";
import { createCard, headingOf } from "./card.js";
import type { Kit } from "./kit.js";
import type { Model } from "./model.js";

/** Put details of the visitor into a link, such as `${visitor.email}`. */
export const fillAddress = (
  address: string,
  valueOf: (name: string) => string | undefined
) =>
  address.replaceAll(
    /\$\{visitor\.(?<name>[\w.]+)\}/gu,
    (_match, name: string) =>
      // The original also writes this word for a detail that is not known.
      encodeURIComponent(valueOf(name) ?? "undefined")
  );

/** Show news in a box above the button, or in the middle of the page. */
export const createAnnouncement = (
  kit: Kit,
  model: Model,
  announcement: Campaign,
  isLightbox: boolean
) => {
  const { button, link, make, picture } = kit;
  const { announcements } = model;
  const display = fieldsOf(announcement.settings.display);
  const action = fieldsOf(display.actionButton);
  const image = fieldsOf(display.image);
  const refuse = () => announcements.refuse(announcement);
  const card = createCard(kit, {
    isModal: isLightbox,
    label: "Announcement",
    onClose: refuse,
  });
  const address = fillAddress(textOf(action.url) ?? "", (name) =>
    textOf(model.visitorField(name))
  );
  const isLink = action.action !== "dismiss" && address !== "";
  const go = link(address, textOf(action.urlLabel) ?? "", {
    class: "button primary action",
  });
  go.addEventListener("click", () => {
    announcements.track("Converted", announcement);
    announcements.dismiss(announcement);
  });
  card.element.classList.add(
    ...(isLightbox ? ["lightbox"] : []),
    ...(display.reversed ? ["reversed"] : []),
    `image-${image.side === "left" || image.side === "right" ? image.side : "top"}`
  );
  card.show(
    picture(textOf(image.url), { class: "cover" }),
    make(
      "div",
      { class: "words" },
      headingOf(kit, textOf(display.title), textOf(display.content)),
      make(
        "div",
        { class: "row" },
        isLink
          ? button(
              textOf(fieldsOf(display.dismissButton).label) || "No thanks",
              refuse,
              { class: "dismiss" }
            )
          : undefined,
        isLink
          ? go
          : button(textOf(action.dismissLabel) || "Got It", refuse, {
              class: "primary dismiss",
            })
      )
    )
  );
  announcements.track("Viewed", announcement);
  if (!isLightbox) {
    return card.element;
  }
  return make(
    "div",
    {
      class: display.overlayState === "dark" ? "overlay dark" : "overlay",
    },
    card.element
  );
};
