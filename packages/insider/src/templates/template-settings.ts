import type { Fields } from "@ownside/core/values";

import type { CampaignSettings } from "../campaign-settings.js";
import type { Device } from "../device.js";

export type Platform = Device["platform"];
export type InsertAction =
  | "after"
  | "before"
  | "insert-beginning"
  | "insert-end";
/** The first letter of the platform. Insider uses it as the name of the device. */
export type DeviceLetter = "m" | "t" | "w";
export interface GridPlace {
  xDirection: "center" | "left" | "right";
  yDirection: "bottom" | "middle" | "top";
}
/** Where a template appears. The names are Insider's own. */
export interface LocationConfig {
  /** Do not follow the element while the page scrolls. */
  disablePositionCalculation?: boolean;
  /** Insider shows only campaigns that have this. */
  frameless?: boolean;
  /** One place for all devices, or one for each. */
  gridConfig?: GridPlace | Partial<Record<DeviceLetter, GridPlace>>;
  /** Place the template over the page. */
  gridIsActive?: boolean;
  insertAction?: InsertAction;
  manualPositionConfig?: {
    bottom: number;
    left: number;
    manualPositionIsActive: boolean;
    right: number;
    top: number;
  };
  /** The element and the place for each device. */
  pe?: Partial<Record<DeviceLetter, { ia: InsertAction; se: string }>>;
  relativePosition?: { element: string; position: { x: number; y: number } };
  /** Place the template next to an element. */
  relativePositioning?: boolean;
  selectedElement?: string;
  /** Show the campaign again to visitors who clicked it. */
  showAlways?: boolean;
  /** Show the campaign together with others that are over the page. */
  showWithOnPage?: boolean;
  /** 0 and 1 are over the page, 2 is inside the page. */
  type?: 0 | 1 | 2;
  /** Use the layer from `zi`. */
  za?: boolean;
  zi?: number;
}
export interface PageSettings extends Fields {
  locationConfig?: LocationConfig & Fields;
  /** Show a button that opens the campaign. */
  ta?: boolean;
  templateFormat?: "inline" | "onpage";
}

/** A campaign together with the template that Insider's service returned. */
export interface Template {
  campaign: CampaignSettings;
  content: string;
  /** Everything from the service, without the content. */
  data: Fields;
  location: LocationConfig;
}
