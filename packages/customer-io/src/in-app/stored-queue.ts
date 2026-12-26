import { day, minute } from "./message-storage.js";
import type { Session } from "./session.js";
import type { Broadcast, DisplaySettings, InAppMessage } from "./types.js";
import type { Visitor } from "./visitor.js";

const broadcastsKey = "gist.web.message.broadcasts";
const messagesKey = "gist.web.message.user";
const queueLifetime = 60 * minute;
const longestSnooze = 43_200;

export interface SavedStep {
  displaySettings?: DisplaySettings;
  stepName?: string;
}
const broadcastOf = (message: InAppMessage): Broadcast | undefined =>
  message.properties?.gist?.broadcast;
/** A broadcast without limits shows on every page until its queue drops it. */
export const isUnlimited = (message: InAppMessage) => {
  const frequency = broadcastOf(message)?.frequency;
  return frequency?.count === 0 && frequency.delay === 0;
};

/** Messages that wait in this browser, and what the visitor already saw. */
export class StoredQueue {
  readonly #session: Session;
  readonly #visitor: Visitor;

  constructor(session: Session, visitor: Visitor) {
    this.#session = session;
    this.#visitor = visitor;
  }

  #messageKey(queueId: string, field: string) {
    return this.#visitor.key(messagesKey, `.message.${queueId}.${field}`);
  }

  async saveMessages(messages: InAppMessage[]) {
    this.#session.storage.write(
      await this.#visitor.key(messagesKey),
      messages.filter((entry) => !broadcastOf(entry)),
      queueLifetime
    );
  }

  async saveBroadcasts(messages: InAppMessage[]) {
    this.#session.storage.write(
      await this.#visitor.key(broadcastsKey),
      messages.filter((entry) => broadcastOf(entry)),
      queueLifetime
    );
  }

  /** Keep the queue for another hour. The result tells whether it was there. */
  async extend() {
    const { storage } = this.#session;
    const messages = storage.extend(
      await this.#visitor.key(messagesKey),
      queueLifetime
    );
    const broadcasts = storage.extend(
      await this.#visitor.key(broadcastsKey),
      queueLifetime
    );
    return messages && broadcasts;
  }

  /** Everything that can show now. Broadcasts come first. */
  async list() {
    const { storage } = this.#session;
    const key = await this.#visitor.key(broadcastsKey);
    const broadcasts = (storage.read<InAppMessage[]>(key) ?? []).filter(
      (entry) => {
        const start = `${key}.${entry.queueId}`;
        const count = broadcastOf(entry)?.frequency.count ?? 0;
        const shown = storage.read<number>(`${start}.numberOfTimesShown`) ?? 0;
        const isDue = storage.read<boolean>(`${start}.shouldShow`) ?? true;
        return isDue && (count === 0 || shown < count);
      }
    );
    const seen =
      storage.read<string[]>(await this.#visitor.key(messagesKey, ".seen")) ??
      [];
    const messages =
      storage.read<InAppMessage[]>(await this.#visitor.key(messagesKey)) ?? [];
    return [
      ...broadcasts,
      ...messages.filter((entry) => !seen.includes(entry.queueId ?? "")),
    ];
  }

  async #findBroadcast(queueId: string) {
    const key = await this.#visitor.key(broadcastsKey);
    const stored = this.#session.storage
      .read<InAppMessage[]>(key)
      ?.find((entry) => entry.queueId === queueId);
    const broadcast = stored && broadcastOf(stored);
    return broadcast && { broadcast, start: `${key}.${queueId}` };
  }

  async markSeen(message: InAppMessage) {
    const { storage } = this.#session;
    const { queueId = "" } = message;
    if (!broadcastOf(message)) {
      const key = await this.#visitor.key(messagesKey, ".seen");
      storage.write(key, [...(storage.read<string[]>(key) ?? []), queueId]);
      return;
    }
    const found = await this.#findBroadcast(queueId);
    if (!found) {
      return;
    }
    const { count, delay } = found.broadcast.frequency;
    const shownKey = `${found.start}.numberOfTimesShown`;
    storage.write(shownKey, (storage.read<number>(shownKey) ?? 0) + 1);
    storage.write(
      `${found.start}.shouldShow`,
      false,
      count === 1 ? undefined : delay * 1000
    );
  }

  /** A dismissed broadcast stays away, unless the account says otherwise. */
  async markDismissed(message: InAppMessage) {
    if (!broadcastOf(message)) {
      return;
    }
    const { queueId = "" } = message;
    const found = await this.#findBroadcast(queueId);
    if (found && found.broadcast.frequency.ignoreDismiss !== true) {
      this.#session.storage.write(`${found.start}.shouldShow`, false);
    }
    await this.forgetStep(queueId);
  }

  /** Another tab must not load the same message in the next five seconds. */
  async markLoading(queueId: string) {
    const key = await this.#messageKey(queueId, "loading");
    this.#session.storage.write(key, true, 5000);
  }

  async isLoading(queueId: string) {
    const key = await this.#messageKey(queueId, "loading");
    return this.#session.storage.read(key) !== null;
  }

  async finishLoading(queueId: string) {
    const key = await this.#messageKey(queueId, "loading");
    this.#session.storage.remove(key);
  }

  async readStep(queueId: string) {
    const key = await this.#messageKey(queueId, "state");
    return this.#session.storage.read<SavedStep>(key);
  }

  async saveStep(queueId: string, step: SavedStep) {
    const key = await this.#messageKey(queueId, "state");
    const { storage } = this.#session;
    storage.write(key, { ...storage.read<SavedStep>(key), ...step }, 30 * day);
  }

  async forgetStep(queueId: string) {
    const key = await this.#messageKey(queueId, "state");
    this.#session.storage.remove(key);
  }

  async snooze(queueId: string, minutes: number) {
    const key = await this.#messageKey(queueId, "snoozed");
    const limited = Math.min(Math.max(Math.floor(minutes), 1), longestSnooze);
    this.#session.storage.write(key, true, limited * minute);
  }

  async isSnoozed(queueId: string) {
    const key = await this.#messageKey(queueId, "snoozed");
    return this.#session.storage.read(key) !== null;
  }
}
