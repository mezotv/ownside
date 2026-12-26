import { textOf } from "@ownside/core/values";

import type { Conversation } from "./conversation.js";
import type { Kit } from "./kit.js";
import type { Model } from "./model.js";
import type { Person } from "./people.js";

/** A picture, or the first letters of a name. */
export const avatar = (
  { make, picture }: Kit,
  label: string,
  image: string | undefined
) => {
  const initials = label
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? "")
    .join("");
  return make(
    "span",
    { "aria-hidden": "true", class: "avatar" },
    picture(image) ?? initials
  );
};

/** Who the visitor talks to in a conversation. */
export const describeConversation = (
  { people, settings }: Model,
  conversation?: Conversation
) => {
  const styles = settings.record("site.chat.styles.introduction");
  const company: Pick<Person, "image" | "label"> = {
    image: textOf(settings.get("site.image")),
    label: textOf(styles.companyTitle) ?? "",
  };
  const status = conversation?.status;
  const isAnnouncement = status === "announcement";
  const isWaiting = status === "new" || status === "unaccepted";
  const members = (conversation?.members ?? []).flatMap(
    (id) => people.get(id) ?? []
  );
  const known = members.length > 0 ? members : people.available();
  const personal = settings.record("site.chat.styles.personal");
  const showsCompany = personal.headerImage === "companyIcon" || isAnnouncement;
  return {
    company,
    faces: showsCompany ? [company] : known.slice(0, 3),
    isOffline: !known.some(({ isAvailable }) => isAvailable),
    subtitle: isWaiting
      ? ""
      : members
          .map(({ title }) => title)
          .filter(Boolean)
          .join(", "),
    title:
      showsCompany || isWaiting || members.length === 0
        ? company.label
        : members.map(({ label }) => label).join(", "),
    waiting: textOf(settings.get("site.chat.messaging.introduction.waiting")),
  };
};
