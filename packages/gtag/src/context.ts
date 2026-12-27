import type { ConsentMode } from "./consent.js";
import type { Environment } from "./environment.js";
import type { TagEvent } from "./event.js";
import type { Linker } from "./linker.js";
import type { PrivacySignals } from "./privacy.js";
import type { Place } from "./regions.js";
import type { Transport } from "./transport.js";
import type { LayerReader } from "./user-fields.js";

/** What all destinations of one tag share. */
export interface Context {
  /** Shortens the addresses of an Analytics hit when it leaves. */
  cleanAddress?: ((address: string) => string) | undefined;
  /** Send an event to one destination, as if the page had done so. */
  dispatch: (
    destination: string,
    event: Pick<TagEvent, "fields" | "granted" | "name" | "origin">
  ) => void;
  /** The first container of the page. Hits of the others refer to it. */
  firstContainer?: string;
  consent: ConsentMode;
  environment: Environment;
  /** Read a value that the page has put in its data layer. */
  layer: LayerReader;
  linker: Linker;
  place: Place;
  privacy: PrivacySignals;
  /** The Google tag that serves an account, or the account itself. */
  scriptOf: (account: string) => string;
  signal: AbortSignal;
  /** A Tag Manager container runs tags on this page. */
  tagManager?: boolean;
  transport: Transport;
}

/** One property, advertising account or Floodlight configuration. */
export interface Destination {
  /** Count an event against the limits now. Returns undefined when it is dropped. */
  admit?: () => TagEvent["limits"];
  /** Send what is waiting. */
  flush: () => void;
  /** Send the event. Calls `done` once the event no longer needs the page. */
  handle: (event: TagEvent, done: () => void) => void;
  /** The page is being hidden or closed. */
  leave: () => void;
  /** A value for the get command. */
  read: (name: string) => TagEvent["fields"][string];
  /** The page returned from the back/forward cache. */
  restore: () => void;
}

const release = "6cg1h1";
const digits =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
/** IDs follow a character that says how long they are. */
const sized = (mark: string, id?: string) =>
  id ? `${mark}${digits.charAt(id.length)}${id}` : "";

type Origin = Pick<TagEvent, "container" | "managed" | "ownContainer">;
/** Who runs the destination: 8 marks a config command and 16 a container. */
const flagsOf = (configures: boolean, managed = false) =>
  `za20${digits.charAt((configures ? 8 : 0) + (managed ? 16 : 0))}`;
const scriptsOf = (first?: string, own?: string) =>
  (first === own ? "" : sized("zb", first)) + sized("zd", first);

/** Identify the script version and the containers of the page. */
export const releaseOf = (
  platform: string,
  { firstContainer }: Pick<Context, "firstContainer">,
  containerId: string | undefined,
  configures: boolean,
  { container, managed }: Origin = {}
) =>
  [
    `45${platform}${release}`,
    sized("v", containerId),
    sized("z8", container),
    flagsOf(configures, managed),
    scriptsOf(firstContainer, containerId),
    "xf1",
  ].join("");

/** The same for advertising hits, which name the account and not its container. */
export const advertisingRelease = (
  platform: "be" | "fe",
  {
    firstContainer,
    tagManager,
  }: Pick<Context, "firstContainer" | "tagManager">,
  { container, managed, ownContainer }: Origin,
  configured?: string
) => {
  // A script that a tag loads for its own hit does not know the containers of the page.
  const isLoadedByTag = container !== undefined && !managed;
  return [
    `45${platform}${release.slice(0, -2)}`,
    sized("v", ownContainer),
    sized(
      "z8",
      container ?? (configured && !ownContainer ? `_${configured}` : undefined)
    ),
    flagsOf(configured !== undefined, managed),
    // The tags of a container count without a script of their own.
    (ownContainer || !tagManager || managed || !container) &&
      scriptsOf(isLoadedByTag ? ownContainer : firstContainer, ownContainer),
    `xe${container ? "a" : "c"}xf1`,
  ]
    .filter(Boolean)
    .join("");
};

/** The conversion linker is a part of the container script, which has its own version. */
export const linkerRelease = (container: string) =>
  `45He6ch0h2${sized("v", container)}${flagsOf(false)}${scriptsOf(container, container)}xeaxf1`;
