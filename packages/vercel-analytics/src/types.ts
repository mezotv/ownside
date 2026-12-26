import type { Fields, Value } from "@ownside/core/values";

export type EventProps = Record<string, string | number | boolean | null>;

/** Flag values, or the names of flags whose values are in the page's markup. */
export type Flags = readonly string[] | Record<string, Value> | null;

interface Shared {
  /** Opaque data that Vercel's own tools attach and that is sent unchanged. */
  __cdp?: Value;
}

export interface AnalyticsEvent extends Shared {
  payload?: { data?: Fields | undefined; name: string } | undefined;
  type: "event" | "pageview";
  url: string;
}

/** Return the event, edited or not, to send it. Return false or null to drop it. */
export type BeforeSend = (
  event: AnalyticsEvent
) => AnalyticsEvent | false | null | undefined;

export interface EventOptions extends Shared {
  flags?: Flags | undefined;
}

export interface PageView extends Shared {
  /** The path to report when the address is rewritten. */
  path?: string | null;
  /** The route pattern, such as /products/[id]. */
  route?: string | null;
}

export interface AnalyticsOptions {
  /** Edit or drop each event before it is sent. */
  beforeSend?: BeforeSend;
  /** Defaults to true. Nothing is stored or sent while consent is denied. */
  consent?: boolean;
  /** Log payloads to the console instead of sending them. */
  debug?: boolean;
  /** Turn off page views for the first page and for navigation. */
  disableAutoTrack?: boolean;
  /** The base address of the collector. Defaults to Vercel's path on this site. */
  endpoint?: string;
  /** Complete addresses that replace the base address for single endpoints. */
  endpoints?: Partial<Record<EndpointName, string>>;
  sdkName?: string;
  sdkVersion?: string;
}

export type EndpointName = "event" | "group" | "identify" | "session" | "view";

interface EventCommand extends Shared {
  data?: EventProps;
  name: string;
  options?: EventOptions;
}
interface IdentifyCommand extends Shared {
  traits?: EventProps;
  userId: string;
}
interface GroupCommand extends Shared {
  groupId: string;
  traits?: EventProps;
}

/** The calls that `window.va` accepts. */
export type AnalyticsCommand =
  | [name: "beforeSend", handler: BeforeSend]
  | [name: "enableCookie" | "reset", argument?: undefined]
  | [name: "event", event: EventCommand]
  | [name: "group", group: GroupCommand]
  | [name: "identify", user: IdentifyCommand]
  | [name: "pageview", view: PageView];
