import type { Fields } from "@ownside/core/values";

import type { RuleIds } from "./settings.js";
import type { PageSettings } from "./templates/template-settings.js";

export interface AnalyticsEvents {
  close?: boolean;
  goal?: boolean;
  impression?: boolean;
  join?: boolean;
  sales?: boolean;
}
/** Behavior that must happen before a campaign shows. */
export interface BehaviorSettings extends Fields {
  /** Wait until the visitor comes back to the page. */
  b?: boolean;
  /** Wait until the visitor is about to leave. */
  bn?: boolean;
  /** Check again when the page changes. */
  rt?: boolean;
  /** Wait until the visitor scrolls. */
  s?: boolean;
}
/** A change that a campaign makes to an element of the page. */
export interface Customization {
  /** Also change similar elements that appear later. */
  asea?: boolean;
  /** For "elementAttr": the attributes that change. */
  attrs?: AttributeChange[];
  /** For the types with HTML. Code in it is removed. */
  html?: string;
  /** For "html": the new element is a badge. */
  ib?: boolean;
  /** For example "sp-custom-12-1". */
  id: string;
  /** For "insertedHTML" and "insertImage": where the new element goes. */
  insertOption?: "after" | "before" | "elementAfter" | "elementBefore";
  /** For "duplicateElement": the elements to copy. */
  originalSelectorString?: string;
  /** For "changedText": the element that gets its content back. */
  parentNodeSelector?: string;
  /** For "html": where the new element goes. "none" and "html" replace the element. */
  placement?: "after" | "append" | "before" | "html" | "none" | "prepend";
  recordId: number | string;
  /** The elements that change. */
  selectorString: string;
  /** For "css": the properties and the values that they get. */
  settings?: Record<
    string,
    { defaultVal?: string; defaultValue?: string; value: string }
  >;
  /** For "slide": what happens with the pictures of the shop's slider. */
  slideList?: SlideChange[];
  /** For "insertImage": the address of the picture. */
  src?: string;
  type: string;
}
export interface AttributeChange {
  key: string;
  type: "added" | "changed" | "deleted";
  val?: string;
  value?: number | string;
}
export type SlideChange =
  | { href: string; order: number; src: string; type: "change" }
  | { newIndex: number; oldIndex: number; type: "move" };
export interface DailyHours {
  /** Weekdays from 0 for Sunday, or "all". */
  d: (number | string)[] | string;
  /** The end, for example "18:00". */
  e: string;
  /** The start, for example "09:00". */
  st: string;
}
/** What a page shows in the browser's tab while the visitor looks at another page. */
export interface TabTalkSettings {
  /** 0 for a fixed title, 1 for a moving one and 2 for a blinking one. */
  animation: 0 | 1 | 2;
  /** The address of the icon. */
  favicon: string;
  message: string;
}
/** The fields that every Insider campaign has. The names are Insider's own. */
export interface CampaignSettings {
  /** Close by itself after `i` milliseconds. */
  ac?: { i: number };
  /** Passed on in reports about recommended products. */
  bundleStrategyId?: string;
  /** The end, in seconds since 1970. */
  ade: number;
  /** The journey that the campaign belongs to. */
  architectId?: number | string;
  /** The start, in seconds since 1970. */
  ads: number;
  /** The event that a reminder is about, as JSON. */
  campaignSettings?: string;
  /**
   * What a message does. WhatsApp: 1 confirms an order, 2 reminds of an event, 3 is
   * automated and 5 is about the cart. Text messages: 1 is about the cart. Templates:
   * 3 welcomes a new phone number.
   */
  campaignTypeId?: number;
  /** Hours for which a closed campaign stays away. */
  ccl?: number;
  /** The changes that a campaign of the page editor makes. */
  cl?: Customization[];
  cn?: string;
  /** The names of the conditions that the campaign waits for. */
  cna?: string | string[];
  cnn?: BehaviorSettings;
  /** Minutes for which an order counts for the journey. */
  conversionDuration?: number;
  /** Days for which the browser remembers the campaign. */
  ct?: number;
  /** Style rules of a campaign of the page editor. */
  css?: string;
  dd?: DailyHours;
  /** The consent that the campaign needs: 1, 2 or 3. */
  fl?: number;
  /** Pass true for `close` if the campaign's own code closes it. */
  effectConfig?: { close?: boolean };
  gaEvents?: AnalyticsEvents;
  /** Count every impression and every click. */
  hbie?: boolean;
  /** The campaign runs code. */
  hasCode?: boolean;
  /** The template shows a coupon code. */
  hasCoupon?: boolean;
  /** Pass false to leave the campaign out of the visitor's history. */
  historyTargeting?: boolean;
  /** Use the segments that Insider calculated on its servers. */
  hus?: boolean;
  /** Show the campaign again to visitors who clicked it. */
  hps?: boolean | undefined;
  id: string;
  /** Campaigns of the newer editor. */
  idet?: boolean;
  /** Never create an Insider profile for a form. */
  inue?: boolean;
  /** The template has one layout for each device. */
  ir?: boolean;
  /** This campaign stands for its whole journey. */
  isMainVariation?: boolean;
  /** Show the campaign only through a trigger. */
  ist?: boolean;
  it?: boolean;
  /** Hours for which a joined campaign stays away. */
  jcl?: number;
  /** Languages, for example "en_US" or "all_ALL". */
  lang: string[] | string;
  /** 2 for templates whose button also gives a coupon code. */
  noteType?: number;
  /** Campaigns with a lower number show first. */
  p?: number;
  /** The product, for example "custom" or "web-instory". */
  pa: string;
  pl: "all" | "mobile" | "tablet" | "web";
  /** What the campaign shows, and where. */
  pageSettings?: PageSettings | undefined;
  /** Where recommended products come from, for example "mostViewed". */
  predictiveFeedSettings?: { feedSource?: string };
  /** The product number. */
  pt?: number;
  /** Replaces the code that the account stores for the campaign. */
  run?: () => void;
  /** Show the campaign again to visitors who closed it. */
  sae?: boolean;
  /** Remember the click for the visit instead of `jcl`. */
  sbc?: boolean;
  /** Remember the closing for the visit instead of `ccl`. */
  sbcl?: boolean;
  /** Credit sales during the visit instead of `sld` hours. */
  sbg?: boolean;
  /** Forget the campaign when the visit ends. */
  sbre?: boolean;
  si?: RuleIds;
  /** The search strategy, for campaigns of Eureka. */
  sid?: number | string;
  /** Passed on in reports about recommended products. */
  strategyId?: string;
  /** Hours for which a sale counts for the campaign. */
  sld?: number;
  /** Milliseconds to wait before the campaign shows. */
  tto?: number;
  /** Change the title of the page while the visitor is on another one. */
  ttt?: TabTalkSettings;
}

export interface Variation {
  /** The percentage of visitors. */
  ratio: number | string;
  /** "n" for a campaign, "cg" for the control group. */
  type: "cg" | "n";
  /** The campaign ID. */
  vi: string;
}
export interface OptInSettings {
  /** The list that receives the contact. */
  clfn?: number;
  /** This campaign's contacts confirm their email address. */
  idoie?: boolean;
  /** The segment that receives the contact. */
  ssi?: number;
  /** Send what the visitor entered to Insider. */
  sutd?: boolean;
}
export interface CampaignBuilder {
  /** The campaign belongs to a banner that another campaign shows. */
  dmrc?: boolean;
  goalBuilderList?: Fields[];
  /** The campaign waits for another campaign. */
  iac?: boolean;
  /** Opt-in settings for campaigns with a form. */
  os?: OptInSettings;
  /** The rule that decides who takes part. */
  s?: number | string | null;
  vs: Variation[];
}
