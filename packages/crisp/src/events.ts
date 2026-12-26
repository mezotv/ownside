import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

export const eventNames = [
  "session:loaded",
  "chat:initiated",
  "chat:opened",
  "chat:closed",
  "message:sent",
  "message:received",
  "message:compose:sent",
  "message:compose:received",
  "user:email:changed",
  "user:phone:changed",
  "user:nickname:changed",
  "user:avatar:changed",
  "website:availability:changed",
  "helpdesk:queried",
] as const;
export type CrispEvent = (typeof eventNames)[number];
/** A tool handler can return a value. Other handlers return nothing. */
export type CrispHandler =
  | ((...values: Value[]) => Value | undefined | Promise<Value | undefined>)
  | ((...values: Value[]) => void);

/** The page can hold one handler for each event, as with the original. */
export const createEvents = () => {
  const handlers = new Map<string, CrispHandler>();
  return {
    clear: () => handlers.clear(),
    emit(name: CrispEvent, ...values: Value[]) {
      if (!handlers.has(name)) {
        return;
      }
      setTimeout(async () => {
        try {
          await handlers.get(name)?.(...values);
        } catch (error) {
          // A page handler must not stop the chat.
          globalThis.reportError?.(error);
        }
      }, 0);
    },
    get: (name: string) => handlers.get(name),
    off(name: string) {
      handlers.delete(name);
    },
    on(name: string, handler: CrispHandler) {
      if (!isCallable(handler)) {
        throw new Error("Handler must be a function");
      }
      handlers.set(name, handler);
    },
  };
};

export type Events = ReturnType<typeof createEvents>;
