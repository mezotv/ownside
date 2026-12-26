import { isFields } from "@ownside/core/values";

import { RECOMMENDATION_PRODUCTS } from "../aliases.js";
import { create, find, setStyle } from "./dom.js";
import type { Template } from "./template-settings.js";

export const OVERLAY = "ins-frameless-overlay";

/** Darken the page behind a template. */
export const addOverlay = ({ campaign, data, location }: Template) => {
  const settings = isFields(data.cssConfig) ? data.cssConfig : {};
  if (!settings["overlay-visibility"]) {
    return;
  }
  const overlay =
    find(`#${OVERLAY}`) ??
    create({
      "aria-hidden": "true",
      "close-on-click": String(settings["overlay-close"]),
      "data-camp-id": campaign.id,
      id: OVERLAY,
    });
  if (!overlay.isConnected) {
    document.body.append(overlay);
  }
  const isHiddenInLandscape =
    find(".ins-prevent-landscape-variable")?.dataset.value === "none" &&
    window.innerWidth > window.innerHeight;
  const isHidden =
    isHiddenInLandscape || RECOMMENDATION_PRODUCTS.includes(campaign.pa);
  setStyle(overlay, {
    "background-color": String(settings["overlay-color"]),
    display: isHidden ? "none" : "block",
    opacity: String(settings["overlay-opacity"]),
    ...(location.za && { "z-index": Number(location.zi) - 1 }),
  });
};
