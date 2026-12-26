import type { Fields, Value } from "@ownside/core/values";

import type { AudienceInstance, AudienceManager } from "./audience-manager.js";
import type { Enrolled } from "./page.js";
import type { CustomerIds, Visitor, VisitorValues } from "./visitor-types.js";

/** Everything that code on the page can store on a tracker. */
export type Member =
  | Value
  | Element
  | Enrolled
  | Enrolled[]
  | AudienceInstance
  | Window
  | Tracker
  | TrackerModule
  | TrackerUtilities
  | TrackerVisitor
  | ((...args: never[]) => void)
  | undefined;
export type Overrides = Record<string, Member>;

export interface TrackerModule {
  [name: string]: Member;
  /** Tells whether the module still waits for something. */
  _d?: () => boolean | number | undefined;
  /** Runs before a request is built. */
  _g?: () => void;
  /** Runs after a request was handed over for delivery. */
  _t?: () => void;
  onLoad?: ModuleListener;
}
export type ModuleListener = (tracker: Tracker, module: TrackerModule) => void;
export type ModuleFactory = (tracker: Tracker) => TrackerModule;

/** The part of the ID service that a tracker needs. */
export interface TrackerVisitor {
  getCustomerIDs?: () => CustomerIds;
  getSupplementalDataID?: (consumer: string, keep: boolean) => string;
  getVisitorValues?: (callback: (values: VisitorValues) => void) => void;
  isAllowed: () => boolean;
  marketingCloudOrgID?: string;
}

export interface TrackerUtilities {
  cookieRead: Tracker["cookieRead"];
  cookieWrite: Tracker["cookieWrite"];
  getIeVersion: () => null;
  getQueryParam: (
    name: string,
    address?: string | null,
    delimiter?: string | null,
    distinguishMissing?: boolean
  ) => string | undefined;
  urlDecode: (text: string) => string;
  urlEncode: (text: string) => string;
}

export type RequestListener = (address: string, ...args: Value[]) => void;
export interface Destination extends Fields {
  c?: string;
  id?: string;
}
export type Postback = Fields & { dests?: Value };

/** The object that every existing implementation calls `s`. */
export interface Tracker {
  [name: string]: Member;
  _c: string;
  _il?: Enrolled[];
  _in?: number;
  account: string;
  allAccounts?: string[];
  AudienceManagement?: AudienceManager | undefined;
  bodyClickFunction?: (() => void) | string | number | boolean | undefined;
  bodyClickTarget?: Element | number | string | boolean | undefined;
  bufferRequests: (on?: boolean) => void;
  c_r: (name: string) => string;
  c_w: Tracker["cookieWrite"];
  callbackWhenReadyToTrack: <Item extends Value | Overrides>(
    context: Member,
    callback: (...args: Item[]) => void,
    args?: Item[]
  ) => void;
  clearVars: () => void;
  clientHints?: Fields | undefined;
  contextData: Fields;
  cookieRead: (name: string) => string;
  cookieWrite: (
    name: string,
    value: string | number,
    lifetime?: Date | 0 | 1
  ) => boolean;
  doPlugins?: ((tracker: Tracker) => void) | undefined;
  doPostbacks: (data: Postback) => void;
  escape: (text: string) => string;
  events?: Value;
  forceOffline: () => void;
  forceOnline: () => void;
  foreachVar: (
    callback: (name: string, value: Member) => void,
    names?: string
  ) => void;
  isReadyToTrack: () => boolean;
  linkTrackEvents?: Value;
  linkTrackVars?: Value;
  loadModule: (name: string, onLoad?: ModuleListener) => void;
  log: (message: string) => void;
  registerPostTrackCallback: (
    callback: RequestListener,
    ...args: Value[]
  ) => void;
  registerPreTrackCallback: (
    callback: RequestListener,
    ...args: Value[]
  ) => void;
  replace: (text: string, search: string, replacement: string) => string;
  sa: (account: string) => void;
  setAccount: (account: string) => void;
  setTagContainer: (name: string) => void;
  t: Tracker["track"];
  tagContainerMarker: string;
  tl: Tracker["trackLink"];
  track: (overrides?: Overrides, variables?: Overrides) => void;
  trackLight: (
    profile: string,
    storeForSeconds?: number,
    incrementBy?: number,
    overrides?: Overrides
  ) => void;
  trackLink: (
    link: Member,
    type?: string,
    name?: string,
    overrides?: Overrides,
    done?: (() => void) | string | null
  ) => void;
  unescape: (text: string) => string;
  Util: TrackerUtilities;
  version: string;
  visitor?: TrackerVisitor | Visitor | undefined;
}

export const isElement = (member: Member): member is Element =>
  member instanceof Element;
/** The text of a variable. Empty variables of any type give an empty text. */
export const textIn = (member: Member) => {
  if (!member || member instanceof Element) {
    return "";
  }
  return String(member);
};
export const namesIn = (text: string) => text.split(",");
