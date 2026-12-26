import { fieldsOf, textOf } from "@ownside/core/values";

import type { Campaign } from "./campaigns.js";
import type { Kit } from "./kit.js";
import type { Model } from "./model.js";
import { avatar, describeConversation } from "./people-view.js";
import { richText } from "./rich-text.js";
import { shorten } from "./stream.js";

const shortLength = 112;

/** Offer a chat with a short message above the button. */
export const createInvite = (kit: Kit, model: Model, invite: Campaign) => {
  const { button, make } = kit;
  const { invites } = model;
  const { displayFullMessage, icon, message } = invite.settings;
  const about = fieldsOf(icon);
  const { company } = describeConversation(model);
  const person =
    about.type === "company"
      ? company
      : (model.people.get(String(about.id)) ??
        model.people.available()[0] ??
        company);
  const text = textOf(message) ?? "";
  const createdAt = Date.now();
  const open = make(
    "div",
    { class: "open", role: "button", tabindex: "0" },
    avatar(kit, person.label, person.image),
    richText(kit, displayFullMessage ? text : shorten(text, shortLength))
  );
  const accept = () => {
    invites.track("Converted", invite, { timeToStart: Date.now() - createdAt });
    invites.dismiss(invite);
    model.open({ id: invite.id, message: text });
  };
  open.addEventListener("click", accept);
  open.addEventListener("keydown", (event) => {
    if (event.target === open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      accept();
    }
  });
  invites.track("Viewed", invite);
  return make(
    "div",
    { "aria-live": "polite", class: "notice invite" },
    open,
    button("Close", () => invites.refuse(invite), {
      class: "icon close",
      icon: "close",
    })
  );
};
