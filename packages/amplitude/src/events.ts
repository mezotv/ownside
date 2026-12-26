import type { Fields } from "@ownside/core/values";

export const SpecialEventType = Object.freeze({
  GROUP_IDENTIFY: "$groupidentify",
  IDENTIFY: "$identify",
  REVENUE: "revenue_amount",
});
export const sessionStart = "session_start";
export const sessionEnd = "session_end";

/** Fields that Amplitude knows next to the name and the properties of an event. */
export interface EventOptions extends Fields {
  app_version?: string | undefined;
  device_id?: string | undefined;
  event_id?: number | undefined;
  insert_id?: string | undefined;
  session_id?: number | undefined;
  time?: number | undefined;
  user_id?: string | undefined;
}
export interface AmplitudeEvent extends EventOptions {
  event_properties?: Fields | undefined;
  event_type: string;
  group_properties?: Fields | undefined;
  groups?: Fields | undefined;
  user_properties?: Fields | undefined;
}
export interface Result {
  /** The HTTP status, or 0 when the event was never sent. */
  code: number;
  event: AmplitudeEvent;
  message: string;
}
/** Every method that starts work returns one of these. */
export interface Pending<Outcome = void> {
  promise: Promise<Outcome>;
}
export const pending = <Outcome>(
  promise: Promise<Outcome>
): Pending<Outcome> => ({ promise });
