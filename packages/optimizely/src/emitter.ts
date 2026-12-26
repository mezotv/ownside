import { randomId } from "@ownside/core/crypto";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import type { Campaign, Change, PageDefinition } from "./project.js";
import type {
  ActionItem,
  CampaignDecision,
  Decision,
  DecisionTicket,
} from "./records.js";

/** What an event describes. Every event fills in the parts that apply. */
export interface EventData {
  actions?: (Omit<ActionItem, "changeSet"> & {
    changeSet: Partial<Change>[];
  })[];
  apiName?: string | undefined;
  audiences?: { id: string; name?: string | undefined }[];
  campaign?: Campaign;
  campaignId?: string;
  category?: string | undefined;
  changes?: Partial<Change>[];
  decision?: Decision | CampaignDecision;
  decisionTicket?: DecisionTicket;
  error?: Error;
  experimentId?: string | undefined;
  layer?: Campaign;
  metadata?: EventData | Fields | null | undefined;
  metrics?: Fields;
  name?: string | undefined;
  newURL?: string;
  page?: PageDefinition;
  pageId?: string | undefined;
  pageIds?: string[];
  properties?: Fields | undefined;
  source?: string;
  tags?: Fields | undefined;
  type?: string;
  variationId?: string | undefined;
  view?: PageDefinition;
  views?: PageDefinition[];
}
export interface OptimizelyEvent {
  data?: EventData | Value;
  name?: string;
  type: string;
}
export interface EventFilter {
  name?: string;
  type?: string;
}
export type Handler<Event extends OptimizelyEvent = OptimizelyEvent> = (
  event: Event
) => void;
export interface Listener {
  filter?: EventFilter | undefined;
  handler: Handler;
  token?: string | undefined;
}
interface Registration {
  handler: Handler;
  /** Listeners that pages add do not see internal events. */
  isPublic: boolean;
  token: string;
}

const keyOf = (filter: EventFilter = {}) => {
  const { name = "", type = "" } = filter;
  return `${type}|${type && name}`;
};
export const toError = <Thrown>(thrown: Thrown) =>
  thrown instanceof Error ? thrown : new Error(String(thrown));

/** Nothing hears of an event once consent has ended, not even in the middle. */
export const createEmitter = (log: Logger, signal: AbortSignal) => {
  const registrations = new Map<string, Registration[]>();
  const emitter = {
    emit(event: OptimizelyEvent, internal = false, nested = false) {
      const { name, type } = event;
      const keys = ["|", keyOf({ type }), keyOf({ name: name ?? "", type })];
      const handlers = keys.flatMap((key) => registrations.get(key) ?? []);
      for (const { handler, isPublic } of handlers) {
        if (signal.aborted) {
          return;
        }
        if (internal && isPublic) {
          continue;
        }
        try {
          handler(event);
        } catch (error) {
          const failure = toError(error);
          log.error(`Error in handler for ${type} ${name}`, failure);
          if (isPublic && !nested) {
            emitter.fail(failure, null, internal);
          }
        }
      }
    },
    fail(
      error: Error,
      metadata: EventData | Fields | null = null,
      internal = false
    ) {
      log.error(error.message, error);
      const name = error.name || "Error";
      const event = { data: { error, metadata }, name, type: "error" };
      emitter.emit(event, internal, true);
    },
  };
  const add = (listener: Listener, isPublic: boolean) => {
    const { filter, handler, token = randomId() } = listener;
    const key = keyOf(filter);
    const list = registrations.get(key) ?? [];
    registrations.set(key, [...list, { handler, isPublic, token }]);
    return token;
  };
  return {
    ...emitter,
    lifecycle(name: string, data?: EventData) {
      emitter.emit({
        ...(data ? { data } : undefined),
        name,
        type: "lifecycle",
      });
    },
    off(token: string) {
      for (const [key, list] of registrations) {
        registrations.set(
          key,
          list.filter((item) => item.token !== token)
        );
      }
    },
    on: (listener: Listener) => add(listener, false),
    onPublic: (listener: Listener) => add(listener, true),
  };
};
export type Emitter = ReturnType<typeof createEmitter>;
