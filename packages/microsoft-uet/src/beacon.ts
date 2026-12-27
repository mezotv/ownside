import { serialize } from "./fields.js";
import type { Wire } from "./fields.js";

const limit = 4096;
// Shorten an oversized request in this order until it fits.
const reductions = [
  ["r", "query"],
  ["el2", "empty"],
  ["ec2", "empty"],
  ["ea2", "empty"],
  ["page_location", "remove"],
  ["page_path", "remove"],
  ["kw", "remove"],
  ["tl", "remove"],
  ["items", "remove"],
  ["p", "query"],
  ["r", "remove"],
  ["p", "remove"],
] as const;

export const requestUrl = (base: string, wire: Wire) =>
  `${base}?${serialize(wire)}`;

export const fit = (base: string, source: Wire) => {
  const wire = new Map(source);
  for (const [name, action] of reductions) {
    if (encodeURI(requestUrl(base, wire)).length <= limit) {
      break;
    }
    const value = wire.get(name);
    if (value === undefined) {
      continue;
    }
    if (action === "remove") {
      wire.delete(name);
    } else {
      const query = action === "query" ? value.split(/%3F|\?/iu)[0] : "";
      wire.set(name, query ?? "");
    }
  }
  return wire;
};

const hide = (element: HTMLElement) => {
  Object.assign(element.style, {
    display: "none",
    height: "0px",
    visibility: "hidden",
    width: "0px",
  });
  element.id = `batBeacon${Math.floor(Math.random() * 1e12)}`;
};

/** Image and beacon requests, grouped under one hidden element. */
export class Beacons {
  readonly container: HTMLElement;
  private readonly alt: string;
  private readonly pending = new Set<Promise<null>>();

  constructor(alt = "") {
    this.alt = alt;
    this.container = document.createElement("div");
    hide(this.container);
    document.body.append(this.container);
  }

  image(url: string) {
    const { promise, resolve } = Promise.withResolvers<null>();
    const image = document.createElement("img");
    const settle = () => {
      this.pending.delete(promise);
      resolve(null);
    };
    image.addEventListener("load", settle);
    image.addEventListener("error", settle);
    hide(image);
    image.width = 0;
    image.height = 0;
    image.alt = this.alt;
    // A page with a permissive referrer policy could otherwise expose a
    // frame path or a query removed from the event fields.
    image.referrerPolicy = "no-referrer";
    this.pending.add(promise);
    this.container.append(image);
    image.src = `${url}&rn=${Math.floor(Math.random() * 1e6)}`;
  }

  /** Unlike sendBeacon, a keepalive request can omit the page's referrer. */
  async ping(url: string) {
    if (
      !globalThis.fetch ||
      !globalThis.Request ||
      !("keepalive" in Request.prototype)
    ) {
      this.image(url);
      return;
    }
    const send = async () => {
      try {
        await fetch(url, {
          credentials: "include",
          keepalive: true,
          method: "POST",
          mode: "no-cors",
          referrerPolicy: "no-referrer",
        });
      } catch {
        // A rejected request may have reached Microsoft. Do not send it twice.
      }
      return null;
    };
    const pending = send();
    this.pending.add(pending);
    await pending;
    this.pending.delete(pending);
  }

  notify(
    type: string,
    detail: { uetEvent?: string; adStorageConsent?: boolean }
  ) {
    this.container.dispatchEvent(
      new CustomEvent(type, { bubbles: true, detail })
    );
  }

  async settled() {
    await Promise.all(this.pending);
  }

  remove() {
    this.container.remove();
  }
}
