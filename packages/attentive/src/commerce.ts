import { every, later } from "@ownside/core/client";
import { isPresent, isText, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createStore, inSeconds } from "./cookies.js";
import { findField } from "./fields.js";
import type { FieldName, FieldReaders } from "./fields.js";
import type { Network } from "./network.js";
import {
  amount,
  asText,
  elementText,
  emailIn,
  lookup,
  phoneIn,
} from "./page-values.js";
import { resolveScope, watchFields } from "./personal-data.js";
import type { PersonalDataScope } from "./personal-data.js";
import { readPixels, shopifyView } from "./pixels.js";
import type { PixelContext } from "./pixels.js";
import { combine, sources } from "./product-events.js";
import type { ProductEvent, SourceOrder } from "./product-events.js";
import { codes } from "./sender.js";
import type { Sender } from "./sender.js";
import type { AttentiveSettings } from "./settings.js";
import type { Visitor } from "./visitor.js";

/** Attentive hard-codes these per merchant. Set the ones that your site needs. */
export interface ProductTracking {
  /** More places to look for a field. A field listed here wins over other tags. */
  fields?: FieldReaders;
  /**
   * Opt in to reading phone numbers and email addresses from this part of the page
   * and from the page's order data. They are kept in cookies and sent with a purchase.
   */
  personalData?: PersonalDataScope;
  /** Turn an unknown Meta pixel event, in lower case, into a product event. */
  rename?: (
    event: string,
    pixel: Fields
  ) => "addtocart" | "productview" | "purchase" | undefined;
  /** The tags to trust for each kind of event, best first. */
  sources?: SourceOrder;
  /** Change an event before it is sent. */
  transform?: (event: ProductEvent) => ProductEvent;
}

interface CommerceOptions {
  network: Network;
  /** Events that wait for the next check. The page can add to it. */
  queue: ProductEvent[];
  sender: Sender;
  settings: AttentiveSettings;
  /** Ignore requests that were made before this start. */
  restarted: boolean;
  tracking: ProductTracking;
  visitor: Visitor;
}

const kinds = {
  addtocart: codes.cart,
  productview: codes.productView,
  purchase: codes.purchase,
};
const cartLabel = /add to cart|add to bag|buy now|add .* to .* (?:cart|bag)/iu;
const productFields = [
  "image",
  "name",
  "sku",
  "price",
  "currency",
  "subProductId",
] as const;

const isSafariPhone = () => {
  const { userAgent } = navigator;
  return (
    userAgent.includes("iPhone") &&
    userAgent.includes("WebKit") &&
    !userAgent.includes("CriOS")
  );
};
const withoutNull = (event: ProductEvent) => {
  const meta: Fields = {};
  for (const [name, value] of Object.entries(event)) {
    if (name !== "type" && isPresent(value)) {
      meta[name] = value;
    }
  }
  return meta;
};

/** Watch the page for viewed, added and bought products. */
export class CommerceTracker {
  private readonly options: CommerceOptions;
  private readonly store = createStore("attntv_mstore_");
  private readonly product: Fields = {};
  private readonly order: Fields = {};
  private seen = 0;
  private lastView: ProductEvent | undefined;

  constructor(options: CommerceOptions) {
    this.options = options;
  }

  start() {
    const { network, tracking } = this.options;
    const { signal } = network;
    performance.setResourceTimingBufferSize(600);
    if (this.options.restarted) {
      this.seen = performance.getEntries().length;
    }
    if (isSafariPhone()) {
      this.watchPhoneButtons();
    }
    if (this.options.settings.bca) {
      this.watchButtons();
    }
    const scope = tracking.personalData && resolveScope(tracking.personalData);
    if (scope) {
      watchFields(scope, this.store, signal);
    }
    this.keepOrderDetails(scope || undefined);
    this.joinAfterCheckout();
    this.matchVisitor();
    every(signal, 500, () => this.check());
  }

  /** Collect what the page did since the last check and report it. */
  private check() {
    const { queue, sender, settings, tracking } = this.options;
    const urls = this.newPixels();
    if (urls.length === 0 && queue.length === 0) {
      return;
    }
    const { rename } = tracking;
    const context: PixelContext = {
      buttons: Boolean(settings.bca),
      ordered: () => {
        const text = this.store.read("products");
        // The number of the place that listed the products follows a colon.
        return isText(text)
          ? parseValue(text.slice(0, text.lastIndexOf(":")))
          : undefined;
      },
      preferSku: Boolean(settings.uss),
      rename:
        rename &&
        ((event, pixel) => {
          const kind = rename(event, pixel);
          return kind && kinds[kind];
        }),
      sources: tracking.sources,
    };
    try {
      this.report(
        [...readPixels(urls, context), ...shopifyView(), ...queue.splice(0)],
        (type, meta) => sender.send(type, meta)
      );
    } catch (error) {
      const { message, name } =
        error instanceof Error ? error : new Error(String(error));
      sender.fail(name, message);
    }
  }

  private newPixels() {
    const entries = performance.getEntries();
    const fresh = entries
      .slice(this.seen)
      .filter(
        (entry) =>
          entry instanceof PerformanceResourceTiming &&
          entry.initiatorType === "img"
      );
    this.seen = entries.length;
    return fresh
      .map(({ name }) => name)
      .filter((name) =>
        /^https:\/\/www\.facebook\.com|v\.shopify|www\.google-analytics\.com/u.test(
          name
        )
      );
  }

  private report(
    events: ProductEvent[],
    send: (type: string, meta: Fields) => void
  ) {
    if (events.length === 0) {
      return;
    }
    const { sources: order } = this.options.tracking;
    const complete = events.map((event) => this.complete(event));
    const previous = this.lastView;
    const reported = combine(complete, order).filter(
      ({ sku, type }) =>
        type !== codes.productView || !previous || previous.sku !== sku
    );
    this.lastView =
      reported.findLast(({ type }) => type === codes.productView) ?? previous;
    for (const event of reported) {
      send(event.type, withoutNull(event));
    }
  }

  private learn(target: Fields, names: readonly FieldName[]) {
    for (const name of names) {
      const found = findField(name, this.options.tracking.fields);
      if (found) {
        target[name] = found.value;
      }
    }
  }

  /** Fill in what the other tag left out, from the page itself. */
  private complete(event: ProductEvent) {
    const { fields = {}, transform } = this.options.tracking;
    const { order, product } = this;
    this.learn(product, productFields);
    this.learn(order, ["orderId", "cartTotal"]);
    const pick = (name: FieldName, page: Fields) =>
      (name in fields
        ? page[name] || event[name]
        : event[name] || page[name]) || null;
    const isView =
      event.type === codes.productView &&
      event.source !== sources.shopifyLiquid;
    if (isView || event.type === codes.cart) {
      const price = [amount(event.price), amount(product.price)];
      event.currency = pick("currency", product);
      event.image = pick("image", product);
      event.price =
        ("price" in fields ? price.toReversed() : price).find(Boolean) ?? null;
      event.name = pick("name", product);
      event.sku = pick("sku", product);
      event.subProductId =
        "subProductId" in fields
          ? pick("subProductId", product)
          : event.sku || product.subProductId || null;
    }
    if (isView) {
      product.subProductId ||= event.sku;
      for (const name of ["sku", "name", "price", "image"] as const) {
        product[name] ||= event[name] || null;
      }
    }
    if (event.type === codes.purchase) {
      event.orderId = pick("orderId", order);
      event.cartTotal = amount(pick("cartTotal", order));
      this.addStored(event, "cartCoupon", "c_sid");
      this.addStored(event, "phone", "p_sid");
      this.addStored(event, "email", "e_sid");
    }
    return transform?.(event) ?? event;
  }

  private addStored(
    event: ProductEvent,
    name: "cartCoupon" | "email" | "phone",
    sourceName: string
  ) {
    const [value, source] = (asText(this.store.read(name)) ?? "").split(":");
    if (value) {
      event[name] ||= value;
      if (source) {
        event[sourceName] = source;
      }
    }
  }

  /** Keep the coupon and contact details, which later checkout pages no longer show. */
  private keepOrderDetails(scope: ParentNode | undefined) {
    const { network, settings } = this.options;
    const constant = settings.dd === "TRUE";
    const names: FieldName[] = scope
      ? ["cartCoupon", "phone", "email", "products"]
      : ["cartCoupon", "products"];
    let attempts = 0;
    let delay = 500;
    const look = () => {
      const expires = inSeconds(600);
      for (const name of names) {
        this.keep(name, expires, scope);
      }
      attempts += 1;
      delay *= constant ? 1 : 1.2;
      if (constant || attempts < 500) {
        later(network.signal, delay, look);
      }
    };
    look();
  }

  private keep(name: FieldName, expires: Date, scope?: ParentNode) {
    const personal = name === "phone" || name === "email";
    const found = findField(
      name,
      this.options.tracking.fields,
      personal ? scope : undefined
    );
    if (!found) {
      return;
    }
    let value =
      asText(found.value)?.replaceAll(/\s/gu, "") ??
      JSON.stringify(found.value);
    if (personal) {
      value = (name === "phone" ? phoneIn(value) : emailIn(value)) ?? "";
    }
    if (value) {
      this.store.write(name, `${value}:${found.source}`, expires);
    }
  }

  private watchButtons() {
    const { network, queue } = this.options;
    for (const button of document.querySelectorAll("button, input")) {
      button.addEventListener(
        "click",
        ({ target }) => {
          let node = target instanceof Element ? target : null;
          for (let depth = 0; depth < 5 && node; depth += 1) {
            if (
              node.matches("button, input") &&
              cartLabel.test(elementText(node))
            ) {
              queue.push({ source: sources.button, type: codes.cart });
              return;
            }
            node = node.parentElement;
          }
        },
        { signal: network.signal }
      );
    }
  }

  /** Safari on iPhones stops image requests when a cart button opens the next page. */
  private watchPhoneButtons() {
    const { network, queue, sender } = this.options;
    let attempts = 0;
    const cancel = every(network.signal, 500, () => {
      const buttons = [...document.querySelectorAll("input,button")].filter(
        (button) => cartLabel.test(elementText(button))
      );
      for (const button of buttons) {
        button.addEventListener(
          "click",
          () => {
            if (this.lastView) {
              const added = { ...this.lastView, type: codes.cart };
              const events = queue.length > 0 ? queue.splice(0) : [added];
              this.report(events, (type, meta) => sender.beacon(type, meta));
            }
          },
          { signal: network.signal }
        );
      }
      attempts += 1;
      if (buttons.length > 0 || attempts > 121) {
        cancel();
      }
    });
  }

  /** Subscribe the phone number that an Attentive checkout field stored earlier. */
  private joinAfterCheckout() {
    const recharge = /\/r\/purchase.*thanks/u.test(location.href);
    const thanked = /[0-9]+\/checkouts\/[0-9a-f]+\/thank_you/iu.test(
      location.pathname
    );
    const charged =
      lookup("chData.last_charged_page_type") === "checkout_page" &&
      lookup("chData.order.last_charged_line_items[0]") !== undefined;
    if (!(recharge || charged || (thanked && lookup("Shopify.checkout")))) {
      return;
    }
    const { sender } = this.options;
    const store = createStore("attntv_checkout_store_");
    const joins = [
      ["joinCheckoutPhone", "checkout-join"],
      ["transactionalJoinCheckoutPhone", "transactional-join"],
    ] as const;
    for (const [name, path] of joins) {
      const phone = asText(store.read(name));
      if (phone) {
        sender.join(path, phone, recharge);
        store.remove(name);
      }
    }
  }

  /** Link the visitor to an ID that the page provides as `__attni`. */
  private matchVisitor() {
    const id = asText(lookup("__attni.id"));
    if (!id || this.store.read("cid_sent")) {
      return;
    }
    const { network, sender, visitor } = this.options;
    const email = this.options.tracking.personalData
      ? asText(lookup("__attni.email"))
      : undefined;
    const query = [
      `id=${visitor.getId()}`,
      `ad=${sender.domain}`,
      `cid=${id}`,
      ...(email ? [`em=${encodeURIComponent(email)}`] : []),
    ];
    network.pixel(`https://id.attentivemobile.com/sh/i?${query.join("&")}`);
    this.store.write("cid_sent", "1");
  }
}
