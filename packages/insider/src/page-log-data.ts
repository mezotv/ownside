import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { pageLocation } from "./addresses.js";
import type { ObjectPart } from "./insider-object.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";
import type { InsiderProduct, RuleName } from "./system-rules.js";
import { capValue, hasFields, isMissing } from "./text.js";

const itemKeys = [
  "id",
  "name",
  "unit_price",
  "unit_sale_price",
  "quantity",
  "subtotal",
  "url",
  "product_image_url",
  "brand",
  "taxonomy",
  "color",
  "size",
  "stock",
  "currency",
  "groupcode",
];
const ruleKeys = {
  cc: "getCartCount",
  cca: "isCouponCodeApplied",
  cp: "isOnCartPage",
  cu: "getCurrency",
  cup: "isOnCouponPage",
  hp: "isOnMainPage",
  la: "getLang",
  li: "isUserLoggedIn",
  lo: "getLocale",
  pdp: "isOnProductPage",
  plp: "isOnCategoryPage",
  rsp: "isOnRegSuccessPage",
  tca: "getTotalCartAmount",
  twa: "getTotalWishlistAmount",
  ty: "isOnAfterPaymentPage",
  wc: "getWishlistCount",
  wl: "isOnWishlistPage",
} satisfies Record<string, RuleName>;
const objectKeys: [key: string, part: ObjectPart, name: string][] = [
  ["la", "user", "language"],
  ["eo", "user", "email_optin"],
  ["so", "user", "sms_optin"],
  ["wo", "user", "whatsapp_optin"],
  ["go", "user", "gdpr_optin"],
  ["ccur", "basket", "currency"],
  ["ctot", "basket", "total"],
  ["csc", "basket", "shipping_cost"],
  ["ttot", "transaction", "total"],
  ["tsc", "transaction", "shipping_cost"],
];
const pages: [name: string, rule: RuleName][] = [
  ["AfterPayment", "isOnAfterPaymentPage"],
  ["Cart", "isOnCartPage"],
  ["Wishlist", "isOnWishlistPage"],
  ["Product", "isOnProductPage"],
  ["RegSuccess", "isOnRegSuccessPage"],
  ["Category", "isOnCategoryPage"],
  ["Main", "isOnMainPage"],
];

const sample = (list: Value, limit: number, name?: string) =>
  Array.isArray(list)
    ? list
        .slice(0, limit)
        .map((item) =>
          capValue(name === undefined ? item : fieldsOf(item)[name], 32)
        )
    : undefined;

/** Split an address. Long parts are cut, which `tr` says. */
export const describeAddress = (address: Value): Fields => {
  if (!isText(address) || !URL.canParse(address)) {
    return { iv: false, raw: address };
  }
  const { hash, hostname, pathname, port, protocol, search } = new URL(
    // Insider encodes the address again, so "%" becomes "%25".
    encodeURI(address)
  );
  return {
    h: hostname,
    iv: true,
    pa: pathname.slice(0, 128),
    pr: protocol.replace(":", ""),
    ...(port && { po: port }),
    ...(search && { s: search.slice(0, 64) }),
    ...(hash && { ha: hash.slice(0, 32) }),
    ...((pathname.length > 128 || search.length > 64 || hash.length > 32) && {
      tr: true,
    }),
  };
};
const withAddresses = (item: Fields): Fields => ({
  ...item,
  product_image_url: describeAddress(item.product_image_url),
  url: describeAddress(item.url),
});
const describeProduct = (product: InsiderProduct | undefined): Fields =>
  withAddresses({
    exc: product?.exchange,
    id: product?.id,
    name: product?.name,
    ncp: product?.notConvertedPrice,
    product_image_url: product?.img,
    quantity: product?.quantity,
    taxonomy: product?.cats,
    unit_price: product?.originalPrice,
    unit_sale_price: product?.price,
    url: product?.url,
  });
const describeProducts = (products: Value) =>
  Array.isArray(products)
    ? products.map((product) => describeProduct(fieldsOf(product)))
    : undefined;

/** Describe what the account's rules say about the page. */
const describeRules = ({ rules }: Site): Fields => {
  const ask = (name: RuleName): Value => rules(name) ?? undefined;
  const found: Fields = Object.fromEntries(
    Object.entries(ruleKeys).map(([key, name]) => [key, ask(name)])
  );
  const list = (name: RuleName, isShown: Value) => {
    const values = isShown ? ask(name) : undefined;
    return Array.isArray(values) ? values : undefined;
  };
  const categories = list("getCategories", found.plp);
  const productCategories = list("getProductCategories", found.pdp);
  return {
    ...found,
    cat: sample(categories, 5),
    catc: categories?.length,
    oid: found.ty ? capValue(ask("getOrderId"), 64) : undefined,
    pcat: sample(productCategories, 5),
    pcatc: productCategories?.length,
    ppl: describeProducts(ask("getPaidProducts")),
    wp: describeProducts(ask("getWishlistProducts")),
    ...(found.pdp === true && {
      prd: describeProduct(rules("getCurrentProduct")),
    }),
  };
};

const items = (value: Value) =>
  Array.isArray(value)
    ? value.map((entry) => {
        const line = fieldsOf(entry);
        const item: Fields = isFields(line.product)
          ? { ...line, ...line.product }
          : line;
        return withAddresses(
          Object.fromEntries(itemKeys.map((key) => [key, item[key]]))
        );
      })
    : undefined;

const isNested = (value: Value) =>
  Array.isArray(value) && value.length > 0
    ? value.some((item) => isFields(fieldsOf(item).product))
    : undefined;

const count = (value: Value) =>
  Array.isArray(value) ? value.length : undefined;

/** Describe the Insider object without personal data. */
const describeObject = ({ data }: Site, isOrder: Value): Fields => {
  const names = (part: ObjectPart, name: string) => {
    const value = data.raw(part, name);
    return hasFields(value) ? Object.keys(value) : undefined;
  };
  const basket = data.raw("basket", "line_items");
  const order = data.raw("transaction", data.isQueue ? "items" : "line_items");
  const attributes = names("user", "custom");
  const identifiers = names("user", "custom_identifiers");
  return {
    page: data.raw("page", "type"),
    ...Object.fromEntries(
      objectKeys.map(([key, part, name]) => [key, data.raw(part, name)])
    ),
    cli: items(basket),
    cls: isNested(basket),
    em: !isMissing(data.raw("user", "email")),
    gcu: hasFields(data.raw("page", "custom")),
    lic: count(data.raw("listing", "items")),
    lid: sample(data.raw("listing", "items"), 3, "id"),
    lpc: count(data.raw("listing", "products")),
    pcu: hasFields(data.raw("product", "custom")),
    pn: !isMissing(data.raw("user", "phone_number")),
    tcu: hasFields(data.part("custom")),
    tli: items(order),
    tls: isNested(order),
    toid: isOrder
      ? capValue(data.raw("transaction", "order_id"), 64)
      : undefined,
    ucc: attributes?.length,
    uci: sample(identifiers, 10),
    ucic: identifiers?.length,
    uck: sample(attributes, 10),
    ucu: hasFields(data.raw("user", "custom")),
    uuid: !isMissing(data.raw("user", "uuid")),
  };
};

const frameworks: [key: string, globals: string[], selectors: string[]][] = [
  ["ga", ["dataLayer", "ga", "gtag"], []],
  ["gtm", [], ['script[src*="googletagmanager.com"]']],
  ["ddl", ["digitalData"], []],
  ["shp", ["Shopify"], []],
  ["tea", ["utag"], []],
  ["fbq", ["fbq", "_fbq"], []],
  ["bs", ["bootstrap"], ['link[href*="bootstrap"]']],
  [
    "react",
    ["__REACT_DEVTOOLS_GLOBAL_HOOK__"],
    ["[data-reactroot]", "[data-reactid]"],
  ],
  ["ng", ["ng", "angular"], ["[ng-version]", "[ng-app]"]],
  [
    "vue",
    ["__VUE__", "Vue"],
    ["[data-v-app]", '[id="app"][data-server-rendered]'],
  ],
  ["nxt", ["__NEXT_DATA__"], ["#__next"]],
  ["nuxt", ["__NUXT__"], ["#__nuxt", "script#__NUXT_DATA__"]],
  ["vtex", ["vtex", "vtexjs", "__RUNTIME__"], []],
];
/** Look a global up without a call to the page's getters. */
const globalNamed = (name: string) => {
  const found = Object.getOwnPropertyDescriptor(window, name);
  const value: Value = found?.value;
  return { exists: found?.get !== undefined || value !== undefined, value };
};
/** Find out which tools and frameworks the page uses. */
const describeTechnology = ({ data }: Site): Fields => {
  const jquery = globalNamed("$").value;
  return {
    io: data.isLegacy,
    iq: Array.isArray(globalNamed("InsiderQueue").value),
    jq:
      globalNamed("jQuery").exists ||
      (isCallable(jquery) &&
        fieldsOf(Object.getOwnPropertyDescriptor(jquery, "fn")?.value)
          .jquery !== undefined),
    sdk: data.isQueue,
    ...Object.fromEntries(
      frameworks.map(([key, globals, selectors]) => [
        key,
        globals.some((name) => globalNamed(name).exists) ||
          selectors.some((selector) => document.querySelector(selector)),
      ])
    ),
  };
};

const referrerHost = () =>
  URL.canParse(document.referrer) ? new URL(document.referrer).hostname : "";

const numberFrom = (value: Value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

/** Describe the page for Insider's integration checks. */
export const describePageLog = (site: Site): Fields => {
  const { device, flow, reporter, rules, settings, shop, store, visitor } =
    site;
  const hits = fieldsOf(store.get(NAMES.hitStatus));
  const found = describeRules(site);
  const flowNow = flow.current;
  const pageRules = describeObject(site, found.ty);
  return {
    brw: { na: device.name, pl: device.platform },
    cf: isNumber(flowNow) ? flowNow : undefined,
    dna: describeTechnology(site),
    err: reporter.found,
    gt: settings.generateTime * 1000,
    hit: { ec: numberFrom(hits.ec), sc: numberFrom(hits.sc) },
    id: visitor.get(),
    io: {
      ...pageRules,
      ...(found.prd !== undefined && {
        prd: withAddresses(
          Object.fromEntries(
            itemKeys.map((key) => [key, site.data.raw("product", key)])
          )
        ),
      }),
    },
    page: pages.find(([, rule]) => rules(rule))?.[0] ?? "Other",
    ref: referrerHost(),
    sa: {
      cart: shop.cartAmount,
      iar: Array.isArray(store.get(NAMES.paidProducts)),
      paid: describeProducts(shop.paid),
      twa: shop.wishlistAmount,
      wish: describeProducts(shop.wishlist),
    },
    sr: found,
    url: describeAddress(pageLocation()),
  };
};
