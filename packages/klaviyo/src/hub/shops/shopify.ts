// oxlint-disable class-methods-use-this -- These answer for one kind of store.
import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { camelize, idOf } from "../../forms/data.js";
import { CartError } from "../../recommendations/cart-error.js";
import { readReply } from "../../replies.js";
import { readShop } from "../page.js";
import { pathOf, shopContext, shopLanguages } from "../shop.js";
import { LoginError } from "./login-error.js";
import { holdRebuy } from "./rebuy.js";
import { RoutedShop } from "./routed-shop.js";
import { emptyCart, readParameter } from "./shop.js";
import type { Cart, LoginRequest, Purchase } from "./shop.js";
import { needsProductPage, readStorefrontProduct } from "./storefront.js";

/** Elements of common Shopify themes that show the cart. */
interface CartElement extends HTMLElement {
  getSectionsToRender?: () => { id: string; selector?: string }[];
}
const usualSections = [
  "cart-drawer",
  "cart-icon-bubble",
  "cart-notification",
  "cart-live-region-text",
].map((id) => ({ id, selector: undefined }));
/** Stores can install more than one app proxy of Klaviyo. */
const proxies = ["", "-1", "-2"];
const json = { "Content-Type": "application/json" };

const titles = (value: Value) =>
  listOf(value)
    .map((item) => textOf(fieldsOf(item).title) ?? "")
    .filter(Boolean);

const readCart = (value: Value): Cart => {
  const cart = fieldsOf(camelize(value));
  return {
    ...emptyCart(textOf(cart.currency)),
    codes: listOf(cart.discountCodes)
      .map(fieldsOf)
      .map(({ applicable, code }) => ({
        code: textOf(code) ?? "",
        isValid: applicable === true,
      })),
    lines: listOf(cart.items)
      .map(fieldsOf)
      .map((line) => ({
        discounts: titles(line.discounts),
        id: idOf(line.key ?? line.id),
        image: textOf(line.image) ?? "",
        link: textOf(line.url) ?? "",
        offers: listOf(line.lineLevelDiscountAllocations)
          .map((item) =>
            textOf(fieldsOf(fieldsOf(item).discountApplication).title)
          )
          .filter(isPresent),
        options: [textOf(line.variantTitle) ?? ""].filter(Boolean),
        originalPrice: numberOf(line.originalPrice) ?? 0,
        plan:
          idOf(fieldsOf(fieldsOf(line.sellingPlanAllocation).sellingPlan).id) ||
          undefined,
        price: numberOf(line.finalPrice) ?? 0,
        product: idOf(line.productId),
        quantity: numberOf(line.quantity) ?? 0,
        title: textOf(line.productTitle) ?? "",
        variant: idOf(line.variantId),
      })),
    offers: titles(cart.cartLevelDiscountApplications),
    originalTotal: numberOf(cart.originalTotalPrice) ?? 0,
    token: textOf(cart.token) ?? "",
    total: numberOf(cart.totalPrice) ?? 0,
  };
};

/** Whether a code changed anything in the cart. */
export const usesCode = (cart: Cart, code: string) =>
  cart.offers.includes(code) ||
  cart.lines.some(({ discounts }) => discounts.includes(code)) ||
  cart.codes.some((item) => item.code === code && item.isValid);

/** Leave the page with a form, as stores expect it. */
export const submitForm = (action: string, values: Record<string, string>) => {
  const form = document.createElement("form");
  form.method = "post";
  form.action = action;
  form.hidden = true;
  for (const [name, value] of Object.entries(values)) {
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = name;
    field.value = value;
    form.append(field);
  }
  document.body.append(form);
  form.submit();
  form.remove();
};

export class ShopifyShop extends RoutedShop {
  private readonly storefrontToken: string | undefined;

  constructor(signal: AbortSignal, storefrontToken?: string) {
    super(signal);
    this.storefrontToken = storefrontToken;
  }

  private get root() {
    return readShop().root ?? "/";
  }
  override get currency() {
    return readShop().currency ?? "USD";
  }
  override get hasCart() {
    return true;
  }
  override get cartLink() {
    return `${this.root}cart`;
  }
  override get startLink() {
    return "/collections/all";
  }
  override get searchQuery() {
    return readParameter("q");
  }
  override get logoutLink() {
    return "/account/logout";
  }
  override get chosenVariant() {
    return new URLSearchParams(location.search).get("variant") ?? undefined;
  }
  override get languages() {
    return shopLanguages();
  }
  override orderLink(store: string, order: string) {
    return store ? `https://shopify.com/${store}/account/orders/${order}` : "";
  }
  override againLink(lines: Purchase[]) {
    return `/cart/${lines.map(({ id, quantity }) => `${id}:${quantity}`).join(",")}`;
  }
  override productLink(link: string) {
    const handle = /\/products\/(?<handle>[^/?#]+)/u.exec(link)?.groups?.handle;
    const { root } = readShop();
    return handle && root ? `${root}products/${handle}` : link;
  }

  private async askProxy(
    query: URLSearchParams,
    headers: Record<string, string>,
    proxy: string
  ) {
    const response = await fetch(
      `/apps/klaviyo${proxy}?service=atlas${query.size > 0 ? `&${query}` : ""}`,
      { headers, signal: this.signal }
    );
    return {
      reply: parseFields(await readReply(response)) ?? {},
      status: response.status,
    };
  }

  override async signIn({
    account,
    client,
    sendsCode = true,
    tag,
    token,
  }: LoginRequest): Promise<Fields> {
    const query = new URLSearchParams();
    if (tag) {
      query.set("fe_tag", tag);
    }
    if (!sendsCode) {
      query.set("send_otp", "false");
    }
    if (client) {
      query.set("onsite_client_id", client);
    }
    query.set("company_id", account);
    const own: Record<string, string> = token
      ? { Authorization: `Bearer ${token}` }
      : {};
    let status = 404;
    for (const proxy of proxies) {
      // oxlint-disable-next-line no-await-in-loop -- The next address is for when this one fails.
      let answer = await this.askProxy(query, own, proxy);
      if (answer.status === 401 && answer.reply.needs_verification !== true) {
        // The old session can be the reason.
        // oxlint-disable-next-line no-await-in-loop -- The next address is for when this one fails.
        answer = await this.askProxy(query, {}, proxy);
      }
      if (answer.status === 200) {
        return answer.reply;
      }
      ({ status } = answer);
      if (status !== 404) {
        throw new LoginError(status, answer.reply);
      }
    }
    throw new LoginError(status);
  }

  /** A last request goes on when the hub or the page ends. */
  private async send(
    path: string,
    body?: Fields,
    { isLast = false, method = body ? "POST" : "GET" } = {}
  ) {
    const init: RequestInit = {
      headers: json,
      method,
      ...(isLast ? { keepalive: true } : { signal: this.signal }),
    };
    if (body) {
      init.body = JSON.stringify(body);
    }
    const response = await fetch(`${this.root}${path}`, init);
    return parseFields(await readReply(response)) ?? {};
  }

  override async readCart() {
    return readCart(await this.send("cart.js"));
  }
  override async changeLine(line: string, quantity: number) {
    return readCart(await this.send("cart/change.js", { id: line, quantity }));
  }
  override async clearCart() {
    await this.send("cart/clear.js", undefined, { method: "POST" });
  }
  override async applyCode(code: string, isLast = false) {
    return readCart(
      await this.send("cart/update.js", { discount: code }, { isLast })
    );
  }

  /** Apply each code for a moment, then put the first ones back, even without the hub. */
  override checkCodes(codes: string[]) {
    return holdRebuy(this.signal, async () => {
      const cart = await this.readCart();
      if (this.signal.aborted) {
        return new Map<string, boolean>();
      }
      const before = cart.codes
        .map(({ code }) => code)
        .toSorted()
        .join(",");
      const works = new Map<string, boolean>();
      for (const code of codes) {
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
      await this.applyCode(before, true);
      return works;
    });
  }

  /** The parts of the page that show the cart. */
  private findSections() {
    const place: CartElement | null = document.querySelector<HTMLElement>(
      "cart-drawer, cart-notification"
    );
    const sections = isCallable(place?.getSectionsToRender)
      ? place.getSectionsToRender()
      : usualSections;
    return { place, sections };
  }

  override async readCartData() {
    return await this.send("cart.js");
  }
  override async changeQuantities(updates: Record<string, number>) {
    await this.send("cart/update.js", { updates });
  }
  override async noteInCart(attributes: Record<string, string>) {
    await this.send("cart/update.js", { attributes });
  }
  override async showCart() {
    const { place, sections } = this.findSections();
    const query = new URLSearchParams({
      sections: sections.map(({ id }) => id).join(","),
    });
    this.showSections(place, sections, await this.send(`?${query}`));
  }

  override async add(lines: Purchase[], isMarked = true) {
    const { place, sections } = this.findSections();
    const reply = await this.send("cart/add.js", {
      items: lines.map(({ id, notes, plan, quantity }) => ({
        id,
        ...(plan && { selling_plan: plan }),
        properties: {
          ...(isMarked && { _source_customer_hub: "true" }),
          ...notes,
        },
        quantity,
      })),
      sections: sections.map(({ id }) => id),
      sections_url: location.pathname,
    });
    if (reply.status === 422) {
      throw new CartError(
        textOf(reply.message) ?? "The store refused it",
        true
      );
    }
    if (!reply.items) {
      throw new CartError("The store did not name what it added");
    }
    return this.showSections(place, sections, fieldsOf(reply.sections));
  }

  /** Replace parts of the page by what the store rendered for the new cart. */
  private showSections(
    place: CartElement | null,
    sections: { id: string; selector?: string | undefined }[],
    html: Fields
  ) {
    let hasBubble = false;
    let isChanged = false;
    for (const { id, selector } of sections) {
      const text = html[id];
      const target = selector
        ? document.querySelector(selector)
        : document.querySelector(`#${CSS.escape(id)}`);
      const fresh = isText(text)
        ? new DOMParser()
            .parseFromString(text, "text/html")
            .querySelector(selector ?? ".shopify-section")
        : undefined;
      if (target && fresh) {
        target.replaceChildren(...fresh.childNodes);
        isChanged = true;
        hasBubble ||= id === "cart-icon-bubble";
      }
    }
    if (isChanged) {
      place?.classList.remove("is-empty");
    }
    return hasBubble;
  }

  override async readProduct(link: string): Promise<Fields | undefined> {
    const target = this.productLink(link);
    if (this.storefrontToken) {
      return readStorefrontProduct(
        this.signal,
        {
          domain: textOf(shopContext().storeDomain),
          token: this.storefrontToken,
          version: "2026-04",
        },
        target
      );
    }
    const response = await fetch(`${target}.js`, {
      headers: json,
      signal: this.signal,
    });
    if (response.status === 404) {
      return undefined;
    }
    if (!response.ok) {
      throw new Error(`The store answered with ${response.status}`);
    }
    const data = parseFields(await readReply(response)) ?? {};
    const variants = listOf(data.variants).map(fieldsOf);
    const options = listOf(data.options)
      .map((option) => textOf(option) ?? textOf(fieldsOf(option).name) ?? "")
      .map((name, index) => ({
        name,
        values: [
          ...new Set(
            variants.map(
              (variant) => textOf(listOf(variant.options)[index]) ?? ""
            )
          ),
        ].map((value) => ({
          colorHex: null,
          name: value,
          swatchImageUrl: null,
        })),
      }));
    return {
      id: idOf(data.id),
      imageUrl: textOf(data.featured_image) ?? "",
      link: target,
      name: data.title,
      options,
      requiresPdpSelection: needsProductPage(data.type),
      variants: variants.map((variant) => ({
        availableForSale: variant.available,
        color: null,
        currency: this.currency,
        id: idOf(variant.id),
        imageUrl: fieldsOf(variant.featured_image).src,
        price: (numberOf(variant.price) ?? 0) / 100,
        selectedOptions: options.map(({ name }, index) => ({
          name,
          value: textOf(listOf(variant.options)[index]) ?? "",
        })),
        title: variant.title,
      })),
    };
  }

  override changeLanguage(locale: string) {
    const [language = "", country = ""] = locale.split("-");
    submitForm("/localization", {
      _method: "put",
      country_code: country,
      form_type: "localization",
      locale_code: language,
      return_to: pathOf(location),
      utf8: "✓",
    });
  }
}
