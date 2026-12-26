import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields } from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import { hubEvents, tellHub } from "../hub/page.js";
import { readToken, recognition } from "../hub/visitor.js";
import { readReply } from "../replies.js";
import type { Tracker } from "../tracker.js";
import { CartError } from "./cart-error.js";
import type { Product } from "./products.js";
import { shownVariant } from "./products.js";
import { putOnShelf, readShelf, takeFromShelf } from "./shelf.js";

const base = "https://atlas-app.services.klaviyo.com/api/onsite/favorites";
const lookAgain = 250;
const mostLooks = 20;

/** The products that a visitor marked. All places on the page share them. */
export class Favorites {
  private readonly busy = new Set<string>();
  private readonly ids = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private list = "";
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(tracker: Tracker, signal: AbortSignal) {
    this.signal = signal;
    this.tracker = tracker;
  }

  has(id: string) {
    return this.ids.has(id);
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
  }

  private set(id: string, isFavorite: boolean) {
    if (isFavorite) {
      this.ids.add(id);
    } else {
      this.ids.delete(id);
    }
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** How this visitor reaches the list at Klaviyo. */
  private access() {
    const token = readToken();
    if (token) {
      return { headers: { Authorization: `Bearer ${token}` }, path: "" };
    }
    const fingerprint = recognition(this.tracker);
    return fingerprint
      ? {
          headers: { "x-klaviyo-fingerprint": fingerprint },
          path: `/${this.tracker.account}/identified`,
        }
      : undefined;
  }

  async load() {
    const access = this.access();
    if (!access) {
      for (const id of await readShelf()) {
        this.set(id, true);
      }
      return;
    }
    try {
      const response = await fetch(base + access.path, {
        headers: { "Content-Type": "application/json", ...access.headers },
        signal: this.signal,
      });
      const reply = parseFields(await readReply(response));
      if (response.ok && reply) {
        this.list = idOf(fieldsOf(reply.wishlist).id);
        for (const item of listOf(reply.products)) {
          this.set(idOf(fieldsOf(item).id), true);
        }
      }
    } catch {
      // The hearts stay empty.
    }
  }

  private async send(
    access: { headers: Record<string, string>; path: string },
    method: "DELETE" | "POST",
    path: string,
    body: Fields
  ) {
    const response = await fetch(`${base}${access.path}/${path}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", ...access.headers },
      method,
      signal: this.signal,
    });
    if (!response.ok) {
      throw new CartError(`Klaviyo refused the favorite: ${response.status}`);
    }
  }

  private async add(product: Product) {
    const access = this.access();
    await (access
      ? this.send(access, "POST", "product/add", {
          product_external_id: product.id,
          variant_external_id: shownVariant(product)?.id ?? null,
        })
      : putOnShelf(product));
    if (!this.list) {
      await this.load();
    }
  }

  private async remove(product: Product) {
    if (!this.list) {
      await this.load();
      this.signal.throwIfAborted();
    }
    const access = this.access();
    await (access
      ? this.send(access, "DELETE", `${this.list}/remove-product`, {
          product_external_id: product.id,
        })
      : takeFromShelf(product.id));
  }

  async toggle(product: Product) {
    const { id } = product;
    if (this.busy.has(id)) {
      return;
    }
    const wasFavorite = this.has(id);
    this.busy.add(id);
    this.set(id, !wasFavorite);
    try {
      await (wasFavorite ? this.remove(product) : this.add(product));
      this.signal.throwIfAborted();
      this.set(id, !wasFavorite);
      tellHub({
        productId: id,
        type: wasFavorite ? "unfavorite" : "favorite",
      });
    } catch {
      this.set(id, wasFavorite);
    } finally {
      this.busy.delete(id);
    }
  }

  /** The Customer Hub can load later than this page. */
  follow() {
    let looks = 0;
    const listen = () => {
      const events = hubEvents();
      if (!events) {
        return false;
      }
      for (const name of ["favorite", "unfavorite"]) {
        events.addEventListener(
          name,
          (event) => {
            if (event instanceof CustomEvent) {
              const id = idOf(fieldsOf(event.detail).productId);
              if (id) {
                this.set(id, name === "favorite");
              }
            }
          },
          { signal: this.signal }
        );
      }
      return true;
    };
    if (listen()) {
      return;
    }
    const timer = setInterval(() => {
      looks += 1;
      if (listen() || looks >= mostLooks) {
        clearInterval(timer);
      }
    }, lookAgain);
    this.signal.addEventListener("abort", () => clearInterval(timer), {
      once: true,
    });
  }
}
