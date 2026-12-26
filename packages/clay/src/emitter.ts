import type { Value } from "@ownside/core/values";

export type Detail = Error | Value;
export type ClayHandler = (...details: Detail[]) => void;
/** Return false to keep an event from the page's handlers. */
export type ClayMiddleware = (name: string, ...details: Detail[]) => boolean;

export const createEmitter = (
  failed: (error: Error, context: string) => void
) => {
  const handlers = new Map<string, Map<ClayHandler, { once: boolean }>>();
  let middleware: ClayMiddleware[] = [];
  const attempt = (context: string, task: () => boolean) => {
    try {
      return task();
    } catch (error) {
      failed(
        error instanceof Error ? error : new Error(String(error)),
        context
      );
      return true;
    }
  };
  const add = (name: string, handler: ClayHandler, once: boolean) => {
    const known = handlers.get(name) ?? new Map();
    known.set(handler, { once });
    handlers.set(name, known);
  };
  return {
    clear() {
      handlers.clear();
      middleware = [];
    },
    emit(name: string, ...details: Detail[]) {
      const isAllowed = middleware.every((entry) =>
        attempt("emitter.middleware", () => entry(name, ...details))
      );
      if (!isAllowed) {
        return;
      }
      const known = handlers.get(name);
      for (const [handler, { once }] of known ?? []) {
        if (once) {
          known?.delete(handler);
        }
        attempt("emitter.handler", () => {
          handler(...details);
          return true;
        });
      }
    },
    off(name: string, handler: ClayHandler) {
      handlers.get(name)?.delete(handler);
    },
    on: (name: string, handler: ClayHandler) => add(name, handler, false),
    once: (name: string, handler: ClayHandler) => add(name, handler, true),
    removeMiddleware(entry: ClayMiddleware) {
      middleware = middleware.filter((other) => other !== entry);
    },
    use(entry: ClayMiddleware) {
      middleware.push(entry);
    },
  };
};
export type Emitter = ReturnType<typeof createEmitter>;
