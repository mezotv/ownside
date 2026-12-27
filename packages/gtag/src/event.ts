import type { Fields, Value } from "@ownside/core/values";

/** The page as it was when an event happened. */
export interface PageState {
  location: string;
  referrer: string;
  title: string;
}

export type ReceiveNumber = (formatted: string, number: string) => void;

export interface TagEvent {
  /** Milliseconds since the epoch. */
  at: number;
  /** Settings of the destination, from its config command. */
  config: Fields;
  /** The Tag Manager container whose tag sent the event. */
  container?: string;
  /** Parameters of this event. */
  fields: Fields;
  /** The event reports that the visitor allowed Google to use data for advertising. */
  granted?: boolean;
  /** A Google tag in a Tag Manager container has set up this destination. */
  managed?: boolean;
  /** The limits that the event reached, when it was counted before it waited. */
  limits?: { burst: boolean; daily: boolean };
  name: string;
  /** The event only passes on contact details. */
  onlyContacts?: boolean;
  /** The numeric container ID of an advertising account. */
  ownContainer?: string;
  /** Who asked for the event. The tag itself measures "automatic" and "engagement". */
  origin: "automatic" | "config" | "created" | "engagement" | "page";
  page: PageState;
  /** Receives the number that replaces the phone number of a config command. */
  receiveNumber?: ReceiveNumber;
  /** Values from the set command. */
  shared: Fields;
  /** Numbered facts that a container's tag reports about its settings. */
  usage?: readonly number[];
  /** The values of send_to that chose this destination, such as "AW-1/label". */
  targets: readonly string[];
}

/** The value for an event. Its own parameters win over the config and set commands. */
export const valueOf = (
  { config, fields, shared }: Pick<TagEvent, "config" | "fields" | "shared">,
  name: string
): Value => fields[name] ?? config[name] ?? shared[name];

// The original decodes the path but keeps the query as it is.
export const readablePath = (url: string) => {
  const index = url.indexOf("?");
  const path = index === -1 ? url : url.slice(0, index);
  try {
    return decodeURIComponent(path) + url.slice(path.length);
  } catch {
    return url;
  }
};

export const pageState = (referrer = document.referrer): PageState => {
  const { hostname, pathname, protocol, search } = location;
  return {
    location: readablePath(`${protocol}//${hostname}${pathname}${search}`),
    referrer: readablePath(referrer),
    title: document.title,
  };
};
