import type { CampaignSettings } from "../campaign-settings.js";
import { findAll, removeElement } from "../elements.js";
import { leadingNumber } from "../text.js";
import { find, setStyle } from "./dom.js";
import type { Rules } from "./dom.js";
import type {
  DeviceLetter,
  GridPlace,
  InsertAction,
  LocationConfig,
  Platform,
} from "./template-settings.js";

/** The space that Insider's templates have around them, in CSS pixels. */
const margin = 15;
const inside = 2;

const letters = { mobile: "m", tablet: "t", web: "w" } satisfies Record<
  Platform,
  DeviceLetter
>;

export const locationOf = ({
  pageSettings,
}: CampaignSettings): LocationConfig => pageSettings?.locationConfig ?? {};
const isInlineEverywhere = (campaign: CampaignSettings) =>
  campaign.idet
    ? campaign.pageSettings?.templateFormat === "inline"
    : locationOf(campaign).type === inside;
/** Templates for all devices name one element for each device. */
const isInlineByDevice = (campaign: CampaignSettings) =>
  Boolean(!campaign.idet && campaign.ir && locationOf(campaign).type === 1);
export const isInline = (campaign: CampaignSettings) =>
  isInlineEverywhere(campaign) || isInlineByDevice(campaign);
/** Whether a template covers a part of the page. */
export const isOnPage = (campaign: CampaignSettings) => {
  const { gridIsActive, type } = locationOf(campaign);
  return campaign.idet
    ? !isInlineEverywhere(campaign)
    : Boolean(gridIsActive) && (type === 0 || type === 1);
};

/** The element that the page must have before a template can show. */
export const anchorOf = (campaign: CampaignSettings, platform: Platform) => {
  const { pe, relativePosition, relativePositioning, selectedElement } =
    locationOf(campaign);
  if (isInlineByDevice(campaign)) {
    return pe?.[letters[platform]]?.se ?? "body";
  }
  if (isInlineEverywhere(campaign)) {
    return selectedElement ?? "body";
  }
  return relativePositioning ? (relativePosition?.element ?? "body") : "body";
};

const insert = (
  wrapper: HTMLElement,
  selector: string,
  action: InsertAction | undefined
) => {
  for (const anchor of findAll(selector)) {
    switch (action) {
      case "after": {
        anchor.after(wrapper);
        break;
      }
      case "before": {
        anchor.before(wrapper);
        break;
      }
      case "insert-beginning": {
        anchor.prepend(wrapper);
        break;
      }
      default: {
        anchor.append(wrapper);
      }
    }
  }
};
const placeInside = (
  wrapper: HTMLElement,
  { insertAction, pe, selectedElement = "body" }: LocationConfig,
  platform: Platform
) => {
  for (const content of wrapper.querySelectorAll(".ins-notification-content")) {
    setStyle(content, {
      display: "inline-block",
      position: "relative",
    });
    content.classList.add("inline-resolution");
  }
  const own = pe?.[letters[platform]];
  insert(wrapper, own?.se ?? selectedElement, own?.ia ?? insertAction);
};

const isPlace = (place: LocationConfig["gridConfig"]): place is GridPlace =>
  place !== undefined && "xDirection" in place;
const placeOver = (
  wrapper: HTMLElement,
  { gridConfig, showWithOnPage }: LocationConfig,
  platform: Platform
) => {
  const own = isPlace(gridConfig)
    ? gridConfig
    : gridConfig?.[letters[platform]];
  wrapper.classList.add(
    `ins-pos-${String(own?.yDirection)}-${String(own?.xDirection)}`
  );
  wrapper.setAttribute("aria-hidden", "false");
  wrapper.setAttribute("role", "dialog");
  if (!showWithOnPage) {
    wrapper.setAttribute("aria-modal", "true");
  }
  document.body.append(wrapper);
};

const placeNextTo = (
  wrapper: HTMLElement,
  { disablePositionCalculation, relativePosition }: LocationConfig,
  platform: Platform,
  signal: AbortSignal
) => {
  document.body.append(wrapper);
  setStyle(wrapper, { position: "absolute" });
  const { element: selector = "body", position = { x: 0, y: 0 } } =
    relativePosition ?? {};
  const move = () => {
    const anchor = find(selector);
    if (!anchor) {
      return;
    }
    const { left, top } = anchor.getBoundingClientRect();
    const height = leadingNumber(getComputedStyle(anchor).height) || 0;
    const below = position.y === 0 ? height : position.y;
    const rules: Rules = {
      top: `${top + window.scrollY + below - margin}px`,
    };
    if (platform !== "mobile") {
      rules.left = `${left + window.scrollX + position.x - margin}px`;
    }
    setStyle(wrapper, rules);
  };
  move();
  if (!disablePositionCalculation) {
    window.addEventListener("resize", move, { signal });
    window.addEventListener("scroll", move, { signal });
  }
};

const moveByHand = (wrapper: HTMLElement, campaign: CampaignSettings) => {
  const { bottom, left, manualPositionIsActive, right, top } = locationOf(
    campaign
  ).manualPositionConfig ?? {
    bottom: 0,
    left: 0,
    manualPositionIsActive: false,
    right: 0,
    top: 0,
  };
  if (!manualPositionIsActive) {
    return;
  }
  setStyle(
    wrapper,
    isOnPage(campaign)
      ? {
          "margin-bottom": `${bottom}px`,
          "margin-left": `${left}px`,
          "margin-right": `${right}px`,
          "margin-top": `${top}px`,
        }
      : {
          left: `${left - right}px`,
          position: "relative",
          top: `${top - bottom}px`,
        }
  );
};

/** Put a template into the page. */
export const place = (
  wrapper: HTMLElement,
  campaign: CampaignSettings,
  { platform, signal }: { platform: Platform; signal: AbortSignal }
) => {
  const location = locationOf(campaign);
  moveByHand(wrapper, campaign);
  for (const part of wrapper.querySelectorAll<HTMLElement>("[data-platform]")) {
    if (part.dataset.platform !== platform) {
      removeElement(part);
    }
  }
  if (isInline(campaign)) {
    placeInside(wrapper, location, platform);
  } else if (isOnPage(campaign)) {
    placeOver(wrapper, location, platform);
  } else if (location.relativePositioning) {
    placeNextTo(wrapper, location, platform, signal);
  }
  if (location.za) {
    setStyle(wrapper, { "z-index": location.zi }, "important");
  }
};
