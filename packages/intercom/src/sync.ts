import { every, later } from "@ownside/core/client";
import { fieldsOf, isPresent, numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, lastAdminPart, partsOf, remember, secondsOf } from "./data.js";
import type { Services } from "./services.js";

/** Times for a workspace that names none, in milliseconds. */
const syncDelay = 10_000;
const lookPause = 5000;
const closingMargin = 500;
/** The longest time that a browser can wait. */
const longest = 2_147_483_647;

/** The service has not noted yet that the visitor saw everything. */
export const isUnseen = ({ read, read_at: at }: Fields) =>
  read === false || !isPresent(at);

export interface SyncParts {
  changed: () => void;
  /** The conversation on the screen, without a new one. */
  current: () => string | undefined;
  load: (id: string, origin: string, extra?: Fields) => void;
}

/** Get what the realtime connection may have missed for the open conversation. */
export const createSync = (
  { data, signal }: Services,
  { changed, current, load }: SyncParts
) => {
  let looked = 0;
  let stop: (() => void) | undefined;
  let closing: { cancel: () => void; key: string } | undefined;

  const rules = () => fieldsOf(data.open.conversation_state_sync_settings);
  const poll = () => {
    const id = current();
    const admin = lastAdminPart(data.conversations.get(id ?? "") ?? {});
    const time = secondsOf(admin?.created_at);
    if (
      id === undefined ||
      time === undefined ||
      !data.present ||
      Date.now() - time < (numberOf(rules().start_timeout) ?? syncDelay)
    ) {
      return;
    }
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    load(id, "State Sync", {
      sync: true,
      nexus_connection_status: JSON.stringify({
        ...data.connection,
        globalConnectionState: data.connection.nexusConnectionState,
      }),
      last_admin_part_created_at: new Date(time).toISOString(),
      last_admin_part_id: idOf(admin?.id),
    });
  };
  /** Look again when the visitor returns to the page. */
  const look = () => {
    const visible = document.visibilityState === "visible";
    const { ably_missed_reply_recovery: recovers, nexus_ably: ably } =
      data.features;
    const id = current();
    const wanted = visible || (recovers !== true && document.hasFocus());
    if (
      id === undefined ||
      !wanted ||
      (ably === true && recovers !== true) ||
      Date.now() - looked < lookPause
    ) {
      return;
    }
    looked = Date.now();
    load(id, "Conversation visibility/focus change");
  };
  document.addEventListener("visibilitychange", look, { signal });
  window.addEventListener(
    "focus",
    () => {
      if (data.features.nexus_ably !== true) {
        look();
      }
    },
    { signal }
  );

  return {
    /** Load again once a conversation that closes later has closed. */
    awaitEnd() {
      const id = current() ?? "";
      const known = data.conversations.get(id) ?? {};
      const time = secondsOf(known.prevent_end_user_replies_timestamp);
      const wait =
        known.prevent_end_user_replies === true && time !== undefined
          ? time + closingMargin - Date.now()
          : 0;
      const key = wait > 0 ? `${id} ${time}` : "";
      if (key === (closing?.key ?? "")) {
        return;
      }
      closing?.cancel();
      closing = key
        ? {
            cancel: later(signal, Math.min(wait, longest), () => {
              load(id, "Conversation Body Fetch for Prevent Replies");
            }),
            key,
          }
        : undefined;
    },
    /** Whether a comment follows a message of the visitor that is not here. */
    misses(id: string, uuid: string, part: Fields) {
      const known = data.conversations.get(id);
      return (
        Boolean(uuid) &&
        uuid !== idOf(part.client_assigned_uuid) &&
        known?.conversation_parts !== undefined &&
        partsOf(known).every((item) => idOf(item.client_assigned_uuid) !== uuid)
      );
    },
    /** Take over replies that the answer to a read report brings. */
    recover(id: string, answer: Fields) {
      const known = new Set(
        partsOf(data.conversations.get(id) ?? {}).map((part) => idOf(part.id))
      );
      if (
        data.features.ably_missed_reply_recovery === true &&
        idOf(answer.id) === id &&
        partsOf(answer).some((part) => !known.has(idOf(part.id)))
      ) {
        remember(data, { ...answer, read: true });
        changed();
      }
    },
    /** Start or stop asking at the interval that the service allows. */
    start() {
      stop?.();
      stop =
        rules().enabled === true && current() !== undefined
          ? every(signal, numberOf(rules().sync_interval) ?? syncDelay, poll)
          : undefined;
    },
  };
};
