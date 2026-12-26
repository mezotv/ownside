import { button, element, show } from "./banner-dom.js";
import type { Child } from "./banner-dom.js";
import { partners } from "./banner-partners.js";
import { bannerStyle } from "./banner-style.js";
import type { Labels } from "./banner-types.js";

const logo = "https://s.adroll.com/i/favicon/adroll-32x32.png";
const box = (...children: Child[]) =>
  element("div", { class: "adroll_consent_box" }, ...children);
const icon = () => {
  const shield = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  shield.setAttribute("viewBox", "0 0 24 24");
  shield.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute(
    "d",
    "M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5zm-1 14-4-4 1.500-1.500 2.500 2.500 5-5L17.500 9.500z"
  );
  shield.append(path);
  return shield;
};

/** The first view of the banner, and the icon that brings it back. */
export const createBannerView = ({ text }: Labels) => {
  const filled = { class: "adroll_consent_button" };
  const linked = { class: "adroll_consent_banner_partners_link_class" };
  const listLabel = text.partnersLink.replace(
    "{count}",
    String(partners.length)
  );
  const buttons = {
    allow: button(text.allowAll, { ...filled, id: "adroll_allow_all" }),
    close: button("×", {
      "aria-label": text.close,
      class: "adroll_consent_close_icon",
    }),
    decline: button(text.declineAll, {
      ...filled,
      id: "adroll_consent_reject",
    }),
    icon: button(icon(), {
      "aria-label": text.manage,
      id: "adroll_consent_persistent_icon_href",
      title: text.manage,
    }),
    partners: button(listLabel, linked),
    purposes: button(listLabel, linked),
    settings: button(text.settings, {
      ...filled,
      id: "adroll_consent_settings",
    }),
  };
  const banner = element(
    "div",
    {
      "aria-labelledby": "adroll_consent_title",
      class: "adroll_consent_banner",
      id: "adroll_consent_banner",
      role: "dialog",
    },
    buttons.close,
    element(
      "div",
      { class: "adroll_consent_notice_title" },
      element("img", {
        alt: "",
        class: "adroll_consent_first_page_logo",
        src: logo,
      }),
      element(
        "span",
        { class: "adroll_consent_title", id: "adroll_consent_title" },
        text.title
      ),
      buttons.settings
    ),
    element(
      "div",
      { class: "adroll_consent_notice_text" },
      box(text.intro, " ", buttons.partners),
      box(text.purposesNote, " ", buttons.purposes),
      box(text.declineNote)
    ),
    element(
      "div",
      { class: "adroll_consent_button_bar" },
      buttons.decline,
      buttons.allow
    )
  );
  const bannerContainer = element(
    "div",
    {
      class: "adroll_consent_banner_container",
      id: "adroll_consent_banner_container",
    },
    banner
  );
  const persistentIcon = element(
    "div",
    {
      class: "adroll_consent_persistent_icon",
      id: "nextroll_consent_persistent_icon",
    },
    buttons.icon
  );
  return {
    buttons,
    container: element(
      "div",
      { class: "adroll_consent_container", id: "adroll_consent_container" },
      element("style", { id: "adroll_consent_style" }, bannerStyle),
      bannerContainer,
      persistentIcon
    ),
    hide() {
      show(bannerContainer, false);
      show(banner, false);
    },
    showBanner() {
      show(persistentIcon, false);
      show(bannerContainer, true);
      show(banner, true);
    },
    showIcon() {
      show(buttons.close, true);
      show(banner, false);
      show(bannerContainer, true);
      show(persistentIcon, true);
    },
  };
};
