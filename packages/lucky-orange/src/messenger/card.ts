import type { Content, Kit } from "./kit.js";
import { richText } from "./rich-text.js";

export interface CardOptions {
  /** Takes the focus and keeps it until the card is closed. */
  isModal?: boolean;
  label: string;
  onClose: () => void;
}

/** A box above the button for surveys and announcements. */
export const createCard = (
  kit: Kit,
  { isModal = false, label, onClose }: CardOptions
) => {
  const { button, make } = kit;
  const content = make("div", { class: "content" });
  const element = make(
    "section",
    {
      "aria-label": label,
      "aria-modal": isModal ? "true" : undefined,
      class: "card",
      role: "dialog",
      tabindex: "-1",
    },
    button("Close", onClose, { class: "icon close", icon: "close" }),
    content
  );
  element.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      onClose();
    }
  });
  return {
    element,
    show: (...items: Content[]) =>
      content.replaceChildren(...items.filter((item) => item !== undefined)),
  };
};

/** A title with a text below it. Accounts can leave out both. */
export const headingOf = (
  kit: Kit,
  title: string | undefined,
  description?: string
) =>
  kit.make(
    "div",
    { class: "heading" },
    title && kit.make("h2", {}, richText(kit, title, { isPlain: true })),
    description && richText(kit, description, { isPlain: true })
  );
