import type { Message } from "./messages.js";

const secondsOf = (cursor: string) => {
  const seconds = Number.parseInt(cursor.slice(0, 8), 16);
  return Number.isNaN(seconds) ? undefined : seconds;
};
const zeros = "0".repeat(16);

/** An ID that sorts after everything the service has sent so far. */
export const temporaryId = () => {
  const random = crypto.getRandomValues(new Uint8Array(8));
  const seconds = Math.floor(Date.now() / 1000).toString(16);
  return (
    seconds.padStart(8, "0") +
    Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
};

/** Whether a message of the visitor still waits for its copy from the service. */
const isUnconfirmed = ({ cursor, temporaryId: temporary }: Message) =>
  temporary !== undefined && cursor === temporary;
const sameMessage = (known: Message, next: Message) =>
  known.id === next.id ||
  (next.temporaryId !== undefined && known.temporaryId === next.temporaryId) ||
  (next.stream !== undefined && known.stream === next.stream);
/** Some services lose the temporary ID, so the text has to do. */
const sameText = (known: Message, next: Message) =>
  isUnconfirmed(known) &&
  next.temporaryId === undefined &&
  known.sender === "user" &&
  next.sender === "user" &&
  known.content.type === "text" &&
  next.content.type === "text" &&
  known.body.trim() === next.body.trim();

/** The messages of a conversation in the order of the service. */
export const createTranscript = () => {
  let messages: Message[] = [];
  /** Put a new message where the service has it. A known one never moves. */
  const insert = (next: Message) => {
    const before = messages.findIndex(
      (message) => !isUnconfirmed(message) && message.cursor > next.cursor
    );
    const place = next.cursor && before !== -1 ? before : messages.length;
    messages = messages.toSpliced(place, 0, next);
  };
  return {
    get all(): readonly Message[] {
      return messages;
    },
    clear() {
      messages = [];
    },
    /** Add a message or complete a known one. Tells whether it was news. */
    merge(next: Message) {
      const known =
        messages.find((message) => sameMessage(message, next)) ??
        messages.findLast((message) => sameText(message, next));
      if (!known) {
        insert(next);
        return true;
      }
      const merged: Message = {
        ...next,
        // The service leaves out what kind of button the visitor used.
        content:
          known.content.type === "text" && next.content.type === "text"
            ? { ...known.content, ...next.content }
            : next.content,
        key: known.key,
        origin: known.origin,
        temporaryId: next.temporaryId ?? known.temporaryId,
      };
      messages = messages.map((message) =>
        message === known ? merged : message
      );
      return known.status === "partial" && merged.status !== "partial";
    },
    remove(id: string) {
      messages = messages.filter((message) => message.id !== id);
    },
    /** Where to continue after a lost connection, with some seconds to spare. */
    get resumeCursor() {
      const seconds = messages
        .filter((message) => message.status === undefined)
        .map((message) => secondsOf(message.cursor))
        .findLast((value) => value !== undefined);
      return seconds === undefined
        ? undefined
        : (seconds - 5).toString(16).padStart(8, "0") + zeros;
    },
    update(id: string, change: Partial<Message>) {
      messages = messages.map((message) =>
        message.id === id ? { ...message, ...change } : message
      );
    },
  };
};
export type Transcript = ReturnType<typeof createTranscript>;
