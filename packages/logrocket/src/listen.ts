import { guarded } from "./items.js";

/** Observe an event before the page handles it, without delaying the page. */
export const listen = <Type extends keyof DocumentEventMap>(
  target: Document | ShadowRoot | Window,
  type: Type,
  signal: AbortSignal,
  handle: (event: DocumentEventMap[Type]) => void
) => {
  const listener = (event: Event) => {
    // SAFETY: The browser dispatches this event type with its own event class.
    guarded(() => handle(event as DocumentEventMap[Type]));
  };
  target.addEventListener(type, listener, {
    capture: true,
    passive: true,
    signal,
  });
};
