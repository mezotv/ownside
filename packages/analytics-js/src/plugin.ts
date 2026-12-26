import type { EventContext, EventType } from "./context.js";

export type PluginType =
  | "after"
  | "before"
  | "destination"
  | "enrichment"
  | "utility";
type Hook = (
  context: EventContext
) => EventContext | Promise<EventContext | undefined> | undefined;
/** Code that sees every event. The type decides when it runs. */
export interface Plugin<Client = object> extends Partial<
  Record<EventType, Hook>
> {
  alternativeNames?: string[];
  /** Send what waits in a batch now. */
  flush?: () => Promise<void>;
  isLoaded: () => boolean;
  load: (context: EventContext, client: Client) => Promise<void> | void;
  name: string;
  ready?: () => Promise<boolean>;
  type: PluginType;
  unload?: (context: EventContext, client: Client) => Promise<void> | void;
  version: string;
}

/** Use one hook for every kind of event. */
export const everyEvent = (hook: Hook): Record<EventType, Hook> => ({
  alias: hook,
  group: hook,
  identify: hook,
  page: hook,
  screen: hook,
  track: hook,
});
