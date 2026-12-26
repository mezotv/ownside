import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import { isMobile } from "./features.js";
import { starterMetadata } from "./starter-data.js";
import type { StoreData } from "./store-data.js";

const freshTime = 60_000;
const place = { display_location: "floating-chat-button" };

/** A question of the account that starts a certain guidance of the assistant. */
export interface Trigger {
  entryPointId: string;
  guidanceId: string;
  text: string;
}

/** One entry with a missing part makes the whole answer invalid. */
export const readTriggers = (value: Value) => {
  const read = listOf(value).map((entry): Trigger | undefined => {
    const [entryPointId, guidanceId, text] = [
      fieldsOf(entry).entryPointId,
      fieldsOf(entry).guidanceId,
      fieldsOf(entry).text,
    ].map((part) => textOf(part)?.trim());
    return entryPointId && guidanceId && text
      ? { entryPointId, guidanceId, text }
      : undefined;
  });
  const triggers = read.filter(isPresent);
  return triggers.length === read.length ? triggers : [];
};

const nameOf = ({ entryPointId, guidanceId }: Trigger) => ({
  entry_point_id: entryPointId,
  guidance_id: guidanceId,
});

/** Load these questions and tell the page what the visitor does with them. */
export const createDiscovery = (current: () => App, store: StoreData) => {
  const seen = new Set<string>();
  let last: { time: number; triggers: Trigger[] } | undefined;
  const emit = (event: string, details: Fields) => {
    const { account, events, features, identity, session, texts } = current();
    if (!features.tracks() || account.accountId === undefined) {
      return;
    }
    events.emit("event:sent", {
      ...(session.conversation && { conversation_id: session.conversation }),
      deviceType: isMobile() ? "mobile" : "desktop",
      event: `discovery-trigger-${event}`,
      metadata: {
        account_id: account.accountId,
        application_id: account.id,
        event_version: 1,
        guest_id: identity.guestId(),
        locale: texts.language,
        occurred_at: new Date().toISOString(),
        pathname: window.location.pathname,
        session_id: identity.sessionId(),
        url: window.location.href,
        ...details,
      },
    });
  };
  return {
    clicked: (trigger: Trigger) =>
      emit("clicked", { ...nameOf(trigger), ...place }),
    failed: (trigger: Trigger) =>
      emit("flow-failed", {
        ...nameOf(trigger),
        failure_class: "transport",
        stage: "message_send",
      }),
    async load() {
      const { account, http } = current();
      if (
        !account.flag("linear_9792_discovery_triggers") ||
        !account.startersUrl
      ) {
        return [];
      }
      if (last && Date.now() - last.time < freshTime) {
        return last.triggers;
      }
      const started = performance.now();
      const { ok, value } = await http.send({
        url: `${account.startersUrl}/conversation-starters/${encodeURIComponent(account.appKey || String(account.id))}/discovery-triggers.json`,
      });
      const triggers = ok ? readTriggers(value) : [];
      last = { time: Date.now(), triggers };
      if (triggers.length > 0) {
        emit("fetch-completed", {
          latency_ms: performance.now() - started,
          request_id: crypto.randomUUID(),
          result_count: triggers.length,
        });
      }
      return triggers;
    },
    metadata: ({ entryPointId, guidanceId }: Trigger) =>
      starterMetadata(
        current(),
        store,
        { discoveryEntryPointId: entryPointId, guidanceId },
        window.location.href
      ),
    shown(triggers: readonly Trigger[]) {
      for (const trigger of triggers) {
        const key = JSON.stringify(nameOf(trigger));
        if (!seen.has(key)) {
          seen.add(key);
          emit("impression", { ...nameOf(trigger), ...place });
        }
      }
    },
  };
};
