import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";

import type { ElementRule } from "./selectors.js";

export type Across = "CENTER" | "LEFT" | "RIGHT";
export type Down = "BOTTOM" | "MIDDLE" | "TOP";
/** A knowledge center that opens beside or inside an element of the page. */
export interface Anchoring {
  /** The corner of the panel that touches the point. */
  align: { across: Across; down: Down };
  element: ElementRule;
  kind: "absolute" | "fixed" | "injection";
  offset: { left: number; top: number };
  /** The point on the element. */
  point: { across: Across; down: Down };
  zIndex: number;
}
export interface Launcher {
  horizontal: number;
  isDraggable: boolean;
  isLeft: boolean;
  size: number;
  vertical: number;
}
/** The settings of both generations of knowledge centers in one form. */
export interface CenterConfig {
  anchor: Anchoring | undefined;
  articleProvider: string | undefined;
  /** Text and colors of the speech bubble. */
  bubble: Fields | undefined;
  community: Fields;
  customEmbed: Fields;
  excluded: string[];
  feedback: Fields;
  greeting: string;
  height: number;
  /** Pictures that the account chose in place of the drawings. */
  icons: Map<string, string>;
  id: string;
  included: string[];
  isFirst: boolean;
  /** The page opens and closes the panel itself. */
  isLauncherHidden: boolean;
  isOpen: boolean;
  isResizable: boolean;
  labels: Value;
  launcher: Launcher;
  /** Colors of the counts, or undefined when they are off. */
  notifications: Fields | undefined;
  search: Fields;
  subtext: string;
  texts: Fields;
  theme: Fields;
  width: number;
  zIndex: number;
}

const topLayer = 2_147_483_000;
const launcherSizes = new Map(
  Object.entries({ LARGE: 64, MEDIUM: 56, SMALL: 40 })
);
export const limited = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), most);
export const heights = { least: 240, most: 960, usual: 700 };
export const widths = { least: 400, most: 640 };
export const amountOf = (value: Value, usual: number) =>
  isNumber(value) ? value : usual;

export const isAcross = (value: Value): value is Across =>
  value === "CENTER" || value === "LEFT" || value === "RIGHT";
export const isDown = (value: Value): value is Down =>
  value === "BOTTOM" || value === "MIDDLE" || value === "TOP";
/** Read a place such as `TOP_LEFT`, `TOP` or `CENTER`. */
export const placeOf = (value: Value) => {
  const parts = (textOf(value) ?? "").split("_");
  return {
    across: parts.find((part): part is Across => isAcross(part)) ?? "CENTER",
    down: parts.find((part): part is Down => isDown(part)) ?? "MIDDLE",
  };
};
const anchorOf = (place: Fields): Anchoring | undefined => {
  if (place.openFrom !== "UI_ELEMENT") {
    return;
  }
  const kind = (textOf(place.type) ?? "").toLowerCase();
  return {
    align: placeOf(place.anchorPosition),
    element: { selector: textOf(place.cssSelector) ?? "" },
    kind: kind === "fixed" || kind === "absolute" ? kind : "injection",
    offset: {
      left: amountOf(place.horizontalOffset, 0),
      top: amountOf(place.verticalOffset, 0),
    },
    point: placeOf(place.embeddedPosition),
    zIndex: amountOf(place.zIndex, 99_998),
  };
};
export const iconsOf = (value: Value) =>
  new Map(
    listOf(value)
      .map((item) => fieldsOf(item))
      .filter(({ url, urlSelected }) => urlSelected && isText(url))
      .map(({ iconType, url }) => [String(iconType), String(url)])
  );
const patternsOf = (value: Value) =>
  Array.isArray(value) ? value.map(String) : [];

/** Read the settings of a knowledge center of the second generation. */
export const secondConfigOf = (config: Fields): CenterConfig => {
  const place = fieldsOf(config.sizeAndPosition);
  const { badgeSize } = fieldsOf(config.iconMetadata);
  const notifications = fieldsOf(config.notifications);
  const bubble = fieldsOf(config.speechBubble);
  const search = fieldsOf(config.searchConfiguration);
  const { articleProvider } = fieldsOf(search.knowledgeBase);
  const isDraggable = Boolean(place.draggable);
  return {
    anchor: anchorOf(place),
    articleProvider: textOf(articleProvider),
    // The original shows no bubble beside a button that stays in its place.
    bubble:
      config.showBubble && bubble.enabled && isDraggable ? bubble : undefined,
    community: fieldsOf(config.community),
    customEmbed: fieldsOf(config.customEmbedConfiguration),
    excluded: patternsOf(config.excludePatterns),
    feedback: fieldsOf(config.feedbackConfiguration),
    greeting: textOf(config.greeting) ?? "",
    height: limited(
      amountOf(place.height, heights.usual),
      heights.least,
      heights.most
    ),
    icons: iconsOf(config.icons),
    id: String(config.kcId),
    included: patternsOf(config.includePatterns),
    isFirst: false,
    isLauncherHidden: false,
    isOpen: Boolean(config.isOpen),
    isResizable: isDraggable,
    labels: config.labels,
    launcher: {
      horizontal: amountOf(place.horizontalOffset, 20),
      isDraggable,
      isLeft: place.badgePosition === "LEFT",

      size: launcherSizes.get(String(badgeSize)) ?? 64,
      vertical: amountOf(place.verticalOffset, 20),
    },
    notifications: notifications.enabled === false ? undefined : notifications,
    search,
    subtext: textOf(config.subtext) ?? "",
    texts: fieldsOf(config.staticFieldsLang),
    theme: fieldsOf(config.theme),
    width: limited(
      amountOf(place.width, widths.least),
      widths.least,
      widths.most
    ),
    zIndex: amountOf(place.zIndex, topLayer),
  };
};
