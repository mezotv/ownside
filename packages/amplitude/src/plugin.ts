import type { Fields } from "@ownside/core/values";

import type { ClientApi } from "./api.js";
import type { AmplitudeEvent, Result } from "./events.js";
import type { Settings } from "./settings.js";

export interface IdentityChange {
  deviceId?: string | undefined;
  userId?: string | undefined;
  userProperties?: Fields | undefined;
}
interface Hooks {
  name?: string;
  onIdentityChanged?: (identity: IdentityChange) => void;
  onOptOutChanged?: (optOut: boolean) => void;
  onReset?: () => void;
  onSessionIdChanged?: (sessionId: number) => void;
  setup?: (settings: Settings, client: ClientApi) => Promise<void> | void;
  teardown?: () => Promise<void> | void;
}
type Processed = AmplitudeEvent | null;
/** Changes events. Null drops the event. `before` plugins run first. */
export interface EventPlugin extends Hooks {
  execute?: (event: AmplitudeEvent) => Processed | Promise<Processed>;
  type?: "before" | "enrichment";
}
/** Receives finished events. */
export interface DestinationPlugin extends Hooks {
  execute: (event: AmplitudeEvent) => Promise<Result>;
  flush?: () => Promise<void> | void;
  type: "destination";
}
export type Plugin = DestinationPlugin | EventPlugin;
