// oxlint-disable class-methods-use-this -- These answer for one kind of store.
import { readCookie } from "@ownside/core/cookies";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { pageMarket } from "../../personal/market.js";
import { readReply } from "../../replies.js";
import { quietly } from "../quietly.js";
import { shopRoutes, updateShopContext } from "../shop.js";
import { cartFields, codesMutation, linesQuery } from "./headless-queries.js";
import { LoginError } from "./login-error.js";
import { RoutedShop } from "./routed-shop.js";
import { readParameter } from "./shop.js";
import type { Cart, LoginRequest, Purchase } from "./shop.js";
import { usesCode } from "./shopify.js";
import {
  StorefrontError,
  askStorefront,
  nodesOf,
  readStorefrontProduct,
  shortId,
} from "./storefront.js";

const version = "2025-07";
const prefix = "gid://shopify/Cart/";

/** The cart belongs to the storefront, which keeps its ID in the browser. */
const findCart = () => {
  const cookie = readCookie("cart");
  if (cookie) {
    return cookie;
  }
  try {
    for (const text of Object.values(localStorage).map(String)) {
      const id = /gid:\/\/shopify\/Cart\/(?<id>[^\s"]+)/u.exec(text)?.groups
        ?.id;
      if (id) {
        return id;
      }
    }
  } catch {
    // The browser can deny the storage.
  }
};
const cartToken = (id: string) =>
  id.startsWith(prefix) ? id.slice(prefix.length) : id;

const cents = (value: Value, count = 1) =>
  Math.round((Number(textOf(fieldsOf(value).amount) ?? 0) / count) * 100);
/** The names of the discounts, each of them once. */
const offersOf = (value: Value) => [
  ...new Set(
    listOf(value)
      .map(fieldsOf)
      .map(({ code, title }) => textOf(title) ?? textOf(code))
      .filter(isPresent)
  ),
];

const readLine = (line: Fields) => {
  const cost = fieldsOf(line.cost);
  const variant = fieldsOf(line.merchandise);
  const product = fieldsOf(variant.product);
  const plan = fieldsOf(fieldsOf(line.sellingPlanAllocation).sellingPlan);
  const quantity = numberOf(line.quantity) ?? 0;
  return {
    discounts:
      listOf(line.discountAllocations).length > 0 ? ["Item Discount"] : [],
    id: textOf(line.id) ?? "",
    image: textOf(fieldsOf(variant.image).url) ?? "",
    link: textOf(product.onlineStoreUrl) ?? "",
    offers: offersOf(line.discountAllocations),
    options: [textOf(variant.title) ?? ""].filter(Boolean),
    originalPrice: cents(cost.subtotalAmount, quantity),
    plan: shortId(plan.id) || undefined,
    price: cents(cost.totalAmount, quantity),
    product: "",
    quantity,
    title: textOf(product.title) ?? "",
    variant: shortId(variant.id),
  };
};

const readCart = (cart: Fields): Cart => {
  const cost = fieldsOf(cart.cost);
  return {
    checkout: textOf(cart.checkoutUrl),
    codes: listOf(cart.discountCodes)
      .map(fieldsOf)
      .map(({ applicable, code }) => ({
        code: textOf(code) ?? "",
        isValid: applicable === true,
      })),
    currency: textOf(fieldsOf(cost.totalAmount).currencyCode) ?? "USD",
    lines: nodesOf(cart.lines).map(readLine),
    offers: offersOf(cart.discountAllocations),
    originalTotal: cents(cost.subtotalAmount),
    token: cartToken(textOf(cart.id) ?? ""),
    total: cents(cost.totalAmount),
  };
};

/** A Shopify store with a site of its own, which talks to Shopify's public API. */
export class HeadlessShop extends RoutedShop {
  private readonly access: { domain: string; token: string; version: string };
  private readsPlans = true;
  private usedCurrency: string | undefined;

  constructor(signal: AbortSignal, domain: string, token: string) {
    super(signal);
    this.access = { domain, token, version };
  }

  override get currency() {
    return this.usedCurrency ?? pageMarket().currency ?? "USD";
  }
  override get hasCart() {
    return Boolean(findCart());
  }
  override get startLink() {
    return "/collections/all";
  }
  override get searchQuery() {
    return readParameter("q");
  }
  override get logoutLink() {
    return shopRoutes().logout ?? "";
  }
  override get chosenVariant() {
    return readParameter("variant") || undefined;
  }
  override orderLink(store: string, order: string) {
    return store ? `https://shopify.com/${store}/account/orders/${order}` : "";
  }
  override againLink() {
    return "#";
  }

  /** Ask about the cart of this browser. A last request goes on without the hub. */
  private async ask(query: string, variables: Fields = {}, isLast = false) {
    const id = findCart();
    if (!id) {
      throw new Error("The storefront has not made a cart yet");
    }
    return await askStorefront(
      isLast ? undefined : this.signal,
      this.access,
      query,
      { cartId: prefix + cartToken(id), ...variables }
    );
  }

  /** Change the cart. Shopify can answer and still refuse. */
  private async change(
    name: string,
    query: string,
    variables: Fields,
    isLast = false
  ) {
    const answer = await this.ask(query, variables, isLast);
    const reply = fieldsOf(answer[name]);
    const [problem] = listOf(reply.userErrors).map(fieldsOf);
    if (problem) {
      throw new Error(textOf(problem.message) || "Shopify refused the change");
    }
    return fieldsOf(reply.cart);
  }

  private keep(cart: Fields) {
    if (!cart.id) {
      throw new Error("Shopify does not know the cart");
    }
    const read = readCart(cart);
    this.usedCurrency = read.currency;
    return read;
  }

  override async readCart(): Promise<Cart> {
    try {
      const { cart } = await this.ask(linesQuery(this.readsPlans));
      return this.keep(fieldsOf(cart));
    } catch (error) {
      // Not every storefront may read subscriptions.
      if (
        !this.readsPlans ||
        !(error instanceof StorefrontError) ||
        !error.isOnlyAbout("sellingPlanAllocation")
      ) {
        throw error;
      }
      this.readsPlans = false;
      return this.readCart();
    }
  }

  override async add(lines: Purchase[]) {
    await this.change(
      "cartLinesAdd",
      `mutation cartLinesAdd($cartId: ID!, $lines: [CartLineInput!]!) {
  cartLinesAdd(cartId: $cartId, lines: $lines) { userErrors { field message } }
}`,
      {
        lines: lines.map(({ id, notes = {}, quantity }) => ({
          attributes: Object.entries(notes).map(([key, value]) => ({
            key,
            value: String(value),
          })),
          merchandiseId: `gid://shopify/ProductVariant/${id}`,
          quantity,
        })),
      }
    );
    return false;
  }

  override async changeLine(id: string, quantity: number) {
    return this.keep(
      await this.change(
        "cartLinesUpdate",
        `mutation cartLinesUpdate($cartId: ID!, $lines: [CartLineUpdateInput!]!) {
  cartLinesUpdate(cartId: $cartId, lines: $lines) {
    cart { ${cartFields(false)} }
    userErrors { field message }
  }
}`,
        { lines: [{ id, quantity }] }
      )
    );
  }

  override async clearCart() {
    await this.change(
      "cartLinesRemove",
      `mutation cartLinesRemove($cartId: ID!, $lineIds: [ID!]!) {
  cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { userErrors { field message } }
}`,
      { lineIds: [] }
    );
  }

  override async applyCode(code: string, isLast = false) {
    return this.keep(
      await this.change(
        "cartDiscountCodesUpdate",
        codesMutation,
        { discountCodes: [code] },
        isLast
      )
    );
  }

  /** Apply each code for a moment, then put the first ones back, even without the hub. */
  override async checkCodes(codes: string[]) {
    const works = new Map(codes.map((code) => [code, false]));
    if (!this.hasCart) {
      return works;
    }
    let before = "";
    try {
      const cart = await this.readCart();
      before = cart.codes
        .map(({ code }) => code)
        .toSorted()
        .join(",");
    } catch {
      // The codes fail in the same way.
    }
    if (this.signal.aborted) {
      return works;
    }
    for (const code of codes.toSorted()) {
      if (this.signal.aborted) {
        break;
      }
      try {
        // oxlint-disable-next-line no-await-in-loop -- The cart takes one code at a time.
        works.set(code, usesCode(await this.applyCode(code), code));
      } catch {
        works.set(code, false);
      }
    }
    await quietly(this.applyCode(before, true));
    return works;
  }

  override async noteInCart(notes: Record<string, string>) {
    const { cart } = await this.ask(`query getCartAttributes($cartId: ID!) {
  cart(id: $cartId) { attributes { key value } }
}`);
    const all = new Map(
      listOf(fieldsOf(cart).attributes)
        .map(fieldsOf)
        .map(({ key, value }) => [textOf(key) ?? "", value])
    );
    for (const [key, value] of Object.entries(notes)) {
      all.set(key, value);
    }
    await this.change(
      "cartAttributesUpdate",
      `mutation cartAttributesUpdate($cartId: ID!, $attributes: [AttributeInput!]!) {
  cartAttributesUpdate(cartId: $cartId, attributes: $attributes) { userErrors { field message } }
}`,
      { attributes: [...all].map(([key, value]) => ({ key, value })) }
    );
  }

  /** The storefront has a route that asks Klaviyo for a session. */
  override async signIn(_request: LoginRequest): Promise<Fields> {
    const response = await fetch("/api/authenticateCustomerHub", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal: this.signal,
    });
    if (response.status !== 200) {
      throw new LoginError(response.status);
    }
    const reply = parseFields(await readReply(response)) ?? {};
    if (reply.customer_id) {
      updateShopContext({ userId: reply.customer_id });
    }
    return { auth_token: reply.auth_token, is_new_user: reply.is_new_user };
  }

  override readProduct(link: string) {
    return readStorefrontProduct(this.signal, this.access, link);
  }
}
