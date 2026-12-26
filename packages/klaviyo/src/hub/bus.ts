import type { Fields } from "@ownside/core/values";

/** What the parts of the hub, and the page around them, tell each other. */
export type HubEvent =
  | { data?: Fields; path: string; type: "navigation" }
  | { faq: Fields; type: "faq" }
  | { isOpen: boolean; type: "open" }
  | { id: string; type: "concierge-objective" }
  | { message: Fields; type: "new-message" }
  | { context: Fields; type: "conversation-context" }
  | {
      /** Whether the page itself shows the new cart. */
      isShown: boolean;
      lines: { quantity: number; variantId: string }[];
      type: "cart-added";
    }
  | { isNew: boolean; type: "cart-changed" }
  | { isQuiet: boolean; product: Fields; type: "favorite" }
  | { product: Fields; type: "scroll-down" | "scroll-up" }
  | { query: string; type: "concierge" }
  | { text: string; type: "chat-message" };

export class HubEvents {
  private readonly listeners = new Set<(event: HubEvent) => void>();

  send(event: HubEvent) {
    // oxlint-disable-next-line unicorn/no-useless-spread -- The list can change in the loop.
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  listen(signal: AbortSignal, listener: (event: HubEvent) => void) {
    this.listeners.add(listener);
    signal.addEventListener("abort", () => this.listeners.delete(listener), {
      once: true,
    });
  }
}
