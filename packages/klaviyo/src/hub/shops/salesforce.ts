// oxlint-disable class-methods-use-this -- These answer for one kind of store.
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { readReply } from "../../replies.js";
import { isReferenceArchitecture, salesforceSite } from "../page.js";
import { quietly } from "../quietly.js";
import { shopRoutes, updateShopContext } from "../shop.js";
import { LoginError } from "./login-error.js";
import { RoutedShop } from "./routed-shop.js";
import { appliedCodes } from "./salesforce-codes.js";
import { emptyCart, readParameter } from "./shop.js";
import type { Cart, LoginRequest, Purchase } from "./shop.js";

const attributes = [
  "data-action",
  "data-url",
  "data-add-to-cart-url",
  "data-cart-url",
  "action",
];
const controller =
  /(?<prefix>\/on\/demandware\.store\/Sites-[^/]+-Site\/[^/]+\/)[A-Z][\dA-Za-z]*-[\dA-Za-z]+/u;

const prefixIn = (address: string | null) =>
  controller.exec(address ?? "")?.groups?.prefix;

/** The address that the controllers of the visitor's language share. */
const findPrefix = () => {
  const nodes = document.querySelectorAll(
    "[data-action], [data-url], [data-add-to-cart-url], [data-cart-url], form[action]"
  );
  for (const node of nodes) {
    for (const name of attributes) {
      const found = prefixIn(node.getAttribute(name));
      if (found) {
        return found;
      }
    }
  }
  for (const link of document.querySelectorAll("a[href]")) {
    const found = prefixIn(link.getAttribute("href"));
    if (found) {
      return found;
    }
  }
};

/** A controller that answers in every language. */
const linkOf = (name: string) => {
  const site = salesforceSite();
  if (site) {
    return `/on/demandware.store/Sites-${site}-Site/default/${name}`;
  }
  const form = document.querySelector('form[action*="Cart-AddProduct"]');
  const action = form?.getAttribute("action");
  return action
    ? new URL(action, location.origin).pathname.replace(
        /Cart-AddProduct$/u,
        name
      )
    : undefined;
};

const digits = (part: string) => part.replaceAll(/\D/gu, "");

/** Read a price such as "$1,234.50" or "1.234,50 €" in cents. */
export const readPrice = (value: Value) => {
  const text = (textOf(value) ?? "").replaceAll(/[^\d.,]/gu, "");
  const mark = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
  const amount =
    mark === -1
      ? Number(text)
      : Number(`${digits(text.slice(0, mark))}.${digits(text.slice(mark))}`);
  return Math.round(amount * 100);
};

const readCart = (cart: Fields): Cart => {
  const totals = fieldsOf(cart.totals);
  const coupons = listOf(totals.discounts)
    .map(fieldsOf)
    .filter(({ couponCode, type }) => type === "coupon" && couponCode);
  const codes = new Map(
    (coupons.length > 0
      ? coupons
      : listOf(cart.couponLineItems).map(fieldsOf)
    ).map(({ applied, couponCode, valid }): [string, boolean] => [
      textOf(couponCode) ?? "",
      Boolean(valid || applied),
    ])
  );
  for (const code of appliedCodes.read()) {
    codes.set(code, codes.get(code) ?? true);
  }
  const empty = emptyCart(
    textOf(cart.currencyCode) ?? textOf(fieldsOf(cart.resources).currency)
  );
  return {
    ...empty,
    codes: [...codes].map(([code, isValid]) => ({ code, isValid })),
    lines: listOf(cart.items)
      .map(fieldsOf)
      .map((line) => ({
        discounts: [],
        id: idOf(line.id ?? line.uuid),
        image: "",
        link: "",
        offers: [],
        options: [],
        originalPrice: 0,
        price: 0,
        product: "",
        quantity: numberOf(line.quantity) ?? 0,
        title: textOf(line.productName) ?? "",
        variant: "",
      })),
    offers: [...codes].flatMap(([code, isValid]) => (isValid ? [code] : [])),
    originalTotal: readPrice(totals.subTotal),
    total: readPrice(totals.grandTotal),
  };
};

/** Salesforce Commerce Cloud. Its pages name the controllers that the hub can ask. */
export class SalesforceShop extends RoutedShop {
  override get cartLink() {
    return (isReferenceArchitecture() && linkOf("Cart-Show")) || "#";
  }
  override get startLink() {
    return "/";
  }
  override get searchQuery() {
    return readParameter("q");
  }
  override get profileLink() {
    return shopRoutes().profile ?? "#";
  }
  override get addressLink() {
    return shopRoutes().addresses ?? "#";
  }
  override get logoutLink() {
    return shopRoutes().logout ?? linkOf("Login-Logout") ?? "#";
  }
  override get hasCart() {
    return true;
  }
  override orderLink() {
    return "#";
  }
  override againLink(lines: Purchase[]) {
    const target = linkOf("KlaviyoRecreate-Cart");
    if (!target || lines.length === 0) {
      return "#";
    }
    // oxlint-disable-next-line sort-keys -- The order is a part of the link.
    const items = lines.map(({ article, id, quantity }) => ({
      productID: article || id,
      quantity,
      options: [],
    }));
    return `${target}?items=${btoa(JSON.stringify(items))}`;
  }

  override async readCart() {
    const prefix = findPrefix();
    if (!prefix) {
      throw new Error("The page names no controller of the store");
    }
    try {
      const response = await fetch(`${prefix}Cart-Show`, {
        headers: { "X-Requested-With": "XMLHttpRequest" },
        signal: this.signal,
      });
      return readCart(parseFields(await readReply(response)) ?? {});
    } catch {
      return readCart({});
    }
  }

  /**
   * The check of the original fails on every code before it asks the store. So its hub
   * offers no button that applies a coupon, and neither does this one.
   */
  override async checkCodes(codes: string[]) {
    await quietly(this.readCart());
    return new Map(codes.map((code) => [code, false]));
  }

  override async add(lines: Purchase[]) {
    const target = isReferenceArchitecture()
      ? linkOf("Cart-AddProduct")
      : undefined;
    const [line] = lines;
    if (!target || !line) {
      throw new Error("The store takes no products from the hub");
    }
    const response = await fetch(target, {
      body: new URLSearchParams(
        lines.length === 1
          ? [
              ["pid", line.id],
              ["quantity", String(line.quantity)],
              ["options", "[]"],
            ]
          : {
              pidsObj: JSON.stringify(
                // oxlint-disable-next-line sort-keys -- The order is a part of the text.
                lines.map(({ id, quantity }) => ({
                  pid: id,
                  qty: quantity,
                  options: "[]",
                }))
              ),
            }
      ),
      method: "POST",
      signal: this.signal,
    });
    const reply = parseFields(await readReply(response));
    if (!response.ok || !reply || reply.error === true) {
      throw new Error(textOf(reply?.message) || "The store refused it");
    }
    return false;
  }

  override async signIn({ client, tag }: LoginRequest): Promise<Fields> {
    const target = linkOf("KlaviyoCustomerHub-Auth");
    if (!target) {
      throw new LoginError(0);
    }
    const query = new URLSearchParams();
    if (client) {
      query.set("onsite_client_id", client);
    }
    if (tag) {
      query.set("fe_tag", tag);
    }
    const response = await fetch(
      `${target}${query.size > 0 ? `?${query}` : ""}`,
      { signal: this.signal }
    );
    if (!response.ok) {
      throw new LoginError(response.status);
    }
    const reply = parseFields(await readReply(response)) ?? {};
    const isKnown = reply.authenticated !== false;
    if (!isKnown) {
      updateShopContext({ userId: null });
    } else if (reply.customer_id) {
      updateShopContext({ userId: reply.customer_id });
    }
    if (reply.storefront_routes) {
      updateShopContext({ storefrontRoutes: reply.storefront_routes });
    }
    return isKnown && reply.auth_token ? reply : {};
  }
}
