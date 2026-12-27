import type { Fields } from "@ownside/core/values";

import type { RumEvent, VitalSource } from "./capture.js";
import { isStandard } from "./catalog.js";
import type { StandardEvents, StandardName } from "./catalog.js";

export type { RumEvent, VitalSource } from "./capture.js";
export type {
  Cart,
  Currency,
  Item,
  Money,
  StandardEvents,
  StandardName,
} from "./catalog.js";
export { isStandard } from "./catalog.js";

export type Purpose = "marketing" | "measurement";
/** Which purposes the visitor granted. */
export type Grants = Readonly<Record<Purpose, boolean>>;
export type SkipReason =
  | "consent_pending"
  | "consent_denied"
  | "unsupported_event"
  | "not_configured"
  | "not_shared"
  | "queue_full"
  | "unavailable"
  | "disposed";
export type FailCode =
  | "invalid_config"
  | "invalid_event"
  | "unknown_event"
  | "start_failed"
  | "mapping_failed"
  | "send_failed";
export interface Skipped {
  status: "skipped";
  reason: SkipReason;
}
export interface Failed {
  status: "failed";
  code: FailCode;
  message: string;
  field?: string;
}
/** Waits in memory for a grant. A refusal, `dispose()` or closing the page deletes it. */
export interface Queued {
  status: "queued";
}
/** The vendor client took the call. This does not confirm delivery. */
export interface HandedOff {
  status: "handed_off";
}
export type Outcome = HandedOff | Queued | Skipped | Failed;

export const skip = (reason: SkipReason): Skipped => ({
  reason,
  status: "skipped",
});
export const fail = (code: FailCode, message: string, field?: string): Failed =>
  field === undefined
    ? { code, message, status: "failed" }
    : { code, field, message, status: "failed" };
/** A configuration problem, or undefined when the condition holds. */
export const expectConfig = (holds: boolean, field: string, message: string) =>
  holds ? undefined : fail("invalid_config", message, field);

export interface Envelope {
  id: string;
  name: string;
  data: Fields;
  /** Only custom events have it. */
  shareWith?: readonly string[] | undefined;
}
/** When and where an event that waited took place. */
export interface Past {
  time: number;
  page: string;
  title: string;
  /** The last page up to then whose address had UTM tags. */
  campaignPage?: string | undefined;
}
/**
 * Why a page view is reported. "restore" means that the browser showed the page
 * again from its back-forward cache.
 */
export type PageReason = "initial" | "route" | "restore" | "manual";
export interface Command {
  event: string;
  payload: object;
}
export interface Running<Sent extends Command = Command> {
  /** Can throw. `past` is present for an event that waited. */
  send: (command: Sent, id: string, past?: Past) => void;
  rum?: ((event: RumEvent) => void) | undefined;
  /** Returns whether the vendor counts this view. */
  page: (reason: PageReason) => boolean;
  updateConsent?: ((grants: Grants) => void) | undefined;
  /** Record the refusal and erase what the vendor stored. */
  refuse: () => void;
  dispose: () => void;
}
type Reserves = (kind: "event" | "field", name: string) => boolean;
export interface Vendor<
  Name extends string = string,
  TakesCustom extends boolean = boolean,
  For extends Purpose = Purpose,
> {
  readonly name: Name;
  readonly purpose: For;
  readonly takesCustom: TakesCustom;
  /** The same text for every route that loads this account. */
  readonly account: string;
  readonly problem?: Failed | undefined;
  /** Whether this vendor would read a custom name as something else. */
  readonly reserves?: Reserves | undefined;
  /** Lower than what the client takes in one burst, because it drops the rest. */
  readonly queueLimit?: number | undefined;
  /** Map an event. It needs no consent, so that a waiting event is checked at once. */
  readonly prepare: (envelope: Envelope) => Command | Skipped | Failed;
  readonly start: (
    grants: Grants,
    rejected?: (event?: string) => void,
    vitals?: VitalSource
  ) => Running;
  /** Erase what an earlier visit stored, without a request. */
  readonly forget?: (() => void) | undefined;
}

type CustomMapper<Sent> = (
  name: string,
  data: Readonly<Record<string, string | number | boolean>>
) => Sent;
interface Definition<Name, For, Sent extends Command> {
  name: Name;
  purpose: For;
  account: string;
  problem?: Failed | undefined;
  queueLimit?: number;
  reserves?: Reserves;
  map: {
    readonly [Event in StandardName]: (
      data: StandardEvents[Event]
    ) => Sent | Skipped;
  };
  start: (
    grants: Grants,
    rejected?: (event?: string) => void,
    vitals?: VitalSource
  ) => Running<Sent>;
  forget?: () => void;
}

const messageOf = <Thrown>(error: Thrown) =>
  error instanceof Error ? error.message : "Unknown error";
export const failure = <Thrown>(code: FailCode, error: Thrown) =>
  fail(code, messageOf(error));

/** Define an adapter. Not public in this version. */
export function defineVendor<
  Sent extends Command,
  const Name extends string,
  const For extends Purpose,
>(
  definition: Definition<Name, For, Sent> & { custom: CustomMapper<Sent> }
): Vendor<Name, true, For>;
export function defineVendor<
  Sent extends Command,
  const Name extends string,
  const For extends Purpose,
>(
  definition: Definition<Name, For, Sent> & { custom?: never }
): Vendor<Name, false, For>;
export function defineVendor<Sent extends Command>({
  custom,
  map,
  start,
  ...definition
}: Definition<string, Purpose, Sent> & {
  custom?: CustomMapper<Sent>;
}): Vendor {
  const { name, purpose } = definition;
  const resolve = ({ data, name: event, shareWith }: Envelope) => {
    if (shareWith) {
      if (purpose === "marketing" && !shareWith.includes(name)) {
        return skip("not_shared");
      }
      // SAFETY: Validation leaves only the declared texts, numbers and flags.
      const fields = data as Record<string, string | number | boolean>;
      return custom ? custom(event, fields) : skip("unsupported_event");
    }
    // An adapter that is older than the event has no entry for it.
    if (!isStandard(event) || !Object.hasOwn(map, event)) {
      return skip("unsupported_event");
    }
    // SAFETY: Validation gives the data the shape of this event.
    const mapper = map[event] as (data: Fields) => Sent | Skipped;
    return mapper(data);
  };
  return {
    ...definition,
    prepare(envelope) {
      try {
        return resolve(envelope);
      } catch (error) {
        return failure("mapping_failed", error);
      }
    },
    // SAFETY: The core passes back only commands that this vendor prepared.
    start: (grants, rejected, vitals) =>
      start(grants, rejected, vitals) as Running,
    takesCustom: custom !== undefined,
  };
}
