import type { XPixelEvent } from "./parameters.js";

const events = new Set([
  "add_to_cart",
  "purchase",
  "begin_checkout",
  "add_payment_info",
  "login",
  "search",
  "sign_up",
  "share",
]);
interface Product {
  id?: string | number;
  item_id?: string | number;
  name?: string;
  item_name?: string;
}
interface Commerce {
  currency?: string;
  transaction_id?: string;
  order_id?: string;
  value?: number;
  items?: readonly Product[];
  purchase?: {
    actionField?: { id?: string; revenue?: string };
    products?: readonly Product[];
  };
}
interface Entry extends Commerce {
  event?: string;
  ecommerce?: Commerce;
}
type LayerEntry = Entry | ["event", string, Entry];
interface LayerWindow extends Window {
  dataLayer?: LayerEntry[];
}

const products = (items: readonly Product[]) =>
  items.flatMap((item) => {
    const id = item.item_id ?? item.id;
    if (id === undefined) {
      return [];
    }
    const name = item.item_name ?? item.name;
    return name
      ? [{ content_id: String(id), content_name: name }]
      : [{ content_id: String(id) }];
  });

const commerceFields = (details: Entry) => {
  const data = details.ecommerce ?? details;
  const output: XPixelEvent = {};
  const value =
    details.value ?? data.value ?? data.purchase?.actionField?.revenue;
  const currency = details.currency ?? data.currency;
  const order =
    details.transaction_id ??
    data.transaction_id ??
    data.order_id ??
    data.purchase?.actionField?.id;
  const items = details.items ?? data.items ?? data.purchase?.products;
  if (value !== undefined) {
    output.value = value;
  }
  if (currency) {
    output.currency = currency.toUpperCase();
  }
  if (items) {
    output.contents = products(items);
  }
  if (order) {
    output.order_id = String(order);
  }
  return output;
};

export const readCommerce = (entry: LayerEntry) => {
  if (!entry) {
    return;
  }
  const args = Array.isArray(entry) || "0" in entry;
  const name = args ? entry[1] : entry.event;
  if (args && entry[0] !== "event") {
    return;
  }
  if (
    !name ||
    name !== String(name) ||
    !events.has(name.trim().toLowerCase())
  ) {
    return;
  }
  const details = args ? (entry[2] ?? {}) : entry;
  return {
    data: commerceFields(details),
    name: `gtm_${name.trim().toLowerCase()}`,
  };
};

export type PastEntries = ReadonlySet<LayerEntry>;
export const pastEntries = (win: LayerWindow): PastEntries =>
  new Set(Array.isArray(win.dataLayer) ? win.dataLayer : []);

export const watchLayer = (
  win: LayerWindow,
  signal: AbortSignal,
  emit: (name: string, fields: XPixelEvent) => void,
  past?: PastEntries
) => {
  let count = 0;
  const observe = (entry: LayerEntry) => {
    if (count >= 100 || signal.aborted) {
      return;
    }
    try {
      const event = readCommerce(entry);
      if (event) {
        count += 1;
        emit(event.name, event.data);
      }
    } catch {
      /* The host application can push unrelated or malformed values. */
    }
  };
  const hook = () => {
    const layer = win.dataLayer;
    if (!Array.isArray(layer) || signal.aborted) {
      return;
    }
    const original = layer.push;
    const push = (...entries: LayerEntry[]) => {
      const length = original.apply(layer, entries);
      for (const entry of entries) {
        observe(entry);
      }
      return length;
    };
    try {
      layer.push = push;
    } catch {
      return;
    }
    signal.addEventListener(
      "abort",
      () => {
        if (layer.push === push) {
          layer.push = original;
        }
      },
      { once: true }
    );
    for (const entry of layer) {
      if (!past?.has(entry)) {
        observe(entry);
      }
    }
  };
  if (win.dataLayer) {
    hook();
  } else {
    const timer = win.setTimeout(hook, 3000);
    signal.addEventListener("abort", () => win.clearTimeout(timer), {
      once: true,
    });
  }
};
