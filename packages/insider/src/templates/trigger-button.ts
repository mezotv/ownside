import { fieldsOf, isPresent } from "@ownside/core/values";

import type { Campaigns } from "../campaigns.js";
import { CAMPAIGN_PREFIX } from "../names.js";
import type { Site } from "../site.js";
import { create, find, hide, setStyle, show } from "./dom.js";
import type { Rules } from "./dom.js";
import type { Template } from "./template-settings.js";

const buttonId = "insTriggerContent";
const bubbleId = "insTriggerSpeechBubble";
const highest = 2_147_483_647;
const middle = {
  position: "absolute",
  top: "50%",
  transform: "translateY(-50%)",
};

const rulesOf = (value: Parameters<typeof fieldsOf>[0]): Rules =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([name, rule]) => [name, String(rule)])
  );
const createBubble = (settings: Rules) => {
  const isLeft = (settings.direction || "left") === "left";
  const bubble = create(
    { id: bubbleId },
    {
      ...middle,
      "background-color": "#ffffff",
      "border-radius": "10px",
      "box-shadow": "0 0 7px 2px rgba(84, 84, 84, 0.4)",
      color: "#000000",
      display: "block",
      "font-size": "14px",
      "letter-spacing": "0",
      "min-width": "185px",
      padding: "5px 10px",
    }
  );
  const side = settings.direction === "left" ? "right" : "left";
  setStyle(bubble, { [side]: "70px", ...settings });
  const label = String(settings.text || "What are you looking for ?");
  const text = create({ innertext: label }, { margin: "0px" }, "p");
  text.textContent = label;
  const arrow = create(
    {},
    {
      "border-bottom": "5px solid transparent",
      "border-top": "5px solid transparent",
      height: "0px",
      width: "0px",
      ...middle,
      [`border-${isLeft ? "left" : "right"}`]: `5px solid ${settings["background-color"] || "#ffffff"}`,
      [isLeft ? "right" : "left"]: "-5px",
    },
    "span"
  );
  bubble.append(text, arrow);
  return bubble;
};

const createButton = ({ data }: Template) => {
  const settings = fieldsOf(data.triggerSettings);
  const direction = String(settings.positionDirection);
  const button = create(
    {
      class: `ins-trigger-position-${direction} ins-trigger-${settings.fixed ? "fixed" : "absolute"}`,
      id: buttonId,
    },
    {
      ...rulesOf(settings.position),
      "background-color": "transparent",
      "box-shadow": "none",
      color: "#ffffff",
      cursor: "pointer",
      display: "none",
      height: String(settings.imageHeight || "auto"),
      width: String(settings.imageWidth || "auto"),
      "z-index": highest,
      ...(isPresent(settings.margin) && {
        [`margin-${direction}`]: String(settings.margin),
      }),
    }
  );
  const filter =
    settings.imageFilter && settings.imageFilter !== "default"
      ? String(settings.imageFilter)
      : "drop-shadow(1px 1px 6px #222)";
  const image = create(
    { src: settings.image === "none" ? "//:0" : String(settings.image) },
    {
      display: "block",
      filter,
      height: String(settings.imageHeight || "auto"),
      width: String(settings.imageWidth || "auto"),
    },
    "img"
  );
  button.append(image);
  return button;
};

/** Show a button that opens the template. The template then waits for a click. */
export const createTriggerButton = (
  { bus, store }: Site,
  campaigns: Campaigns
) => {
  /** 1 while the template is open, 0 after the visitor made it small. */
  const remember = (id: string, state: 0 | 1) =>
    store.update(
      CAMPAIGN_PREFIX + id,
      { triggerHide: state },
      campaigns.expiry(campaigns.get(id))
    );
  return {
    /** Replace the template by its button. */
    minimize(id: string) {
      remember(id, 0);
      const button = find(`#${buttonId}`);
      if (button) {
        show(button);
      }
    },
    remove() {
      find(`#${buttonId}`)?.remove();
    },
    start(template: Template, signal: AbortSignal, open: () => void) {
      const { campaign, data } = template;
      if (!campaign.pageSettings?.ta) {
        open();
        return;
      }
      const settings = fieldsOf(data.triggerSettings);
      const button = find(`#${buttonId}`) ?? createButton(template);
      if (!button.isConnected) {
        document.body.append(button);
      }
      if (settings.speechBubble && !find(`#${bubbleId}`)) {
        button.append(createBubble(rulesOf(settings.bubbleConfig)));
      }
      const isSmall = campaigns.storage(campaign.id)?.triggerHide === 0;
      if (settings.showFirst || isSmall) {
        show(button);
      } else {
        open();
      }
      bus.dispatch("info:trigger:visible", campaign.id);
      button.addEventListener(
        "click",
        () => {
          hide(button);
          remember(campaign.id, 1);
          open();
        },
        { signal }
      );
    },
  };
};
export type TriggerButton = ReturnType<typeof createTriggerButton>;
