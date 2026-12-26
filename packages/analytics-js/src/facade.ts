import type { AnalyticsEvent } from "./context.js";
import { toDate, withDates } from "./dates.js";
import {
  copy,
  fieldsOf,
  isCallable,
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
} from "./values.js";
import type { Fields, Value } from "./values.js";

const simplify = (key: string) =>
  key.replaceAll(/[^a-z0-9.]+/giu, "").toLowerCase();

/** Look up a dotted path and ignore case, spaces, dashes and underscores. */
export const findPath = (source: Value, path: string): Value => {
  let current = source;
  for (const part of path.split(".")) {
    if (Array.isArray(current)) {
      current = current[Number(part)];
      continue;
    }
    if (!isFields(current)) {
      return undefined;
    }
    const fields: Fields = current;
    const wanted = simplify(part);
    const key = Object.hasOwn(fields, part)
      ? part
      : Object.keys(fields).find((name) => simplify(name) === wanted);
    current = key === undefined ? undefined : fields[key];
  }
  return current;
};

const emailPattern = /.+@.+\..+/u;
const orderPattern =
  /^[ _]?completed[ _]?order[ _]?|^[ _]?order[ _]?completed[ _]?$/iu;
const trimmed = (value: Value) => (isText(value) ? value.trim() : undefined);
const amountOf = (value: Value) => {
  if (isNumber(value)) {
    return value || undefined;
  }
  // Text can end with a currency, such as "$12.50 USD".
  const [digits] =
    /^\s*[+-]?(?:\d+\.?\d*|\.\d+)/u.exec(
      isText(value) ? value.replaceAll("$", "") : ""
    ) ?? [];
  return digits === undefined ? undefined : Number(digits);
};
const amount = (value: Value) => Number(value) || 0;

/** Helpers of track calls. Other events can hold fields with the same names. */
const orderHelpers = new Set([
  "cartId",
  "cents",
  "checkoutId",
  "coupon",
  "couponId",
  "currency",
  "discount",
  "id",
  "orderId",
  "paymentId",
  "paymentMethod",
  "plan",
  "price",
  "productId",
  "products",
  "promotionId",
  "quantity",
  "query",
  "repeat",
  "revenue",
  "reviewId",
  "shipping",
  "shippingMethod",
  "sku",
  "subtotal",
  "tax",
  "total",
  "value",
  "wishlistId",
]);

/**
 * Read-only helpers around one event for middleware and classic destinations. Some
 * helpers read other fields for other event types, as they do in Analytics.js.
 */
export class Facade {
  /** The event itself. Middleware can change it before calling next. */
  readonly obj: AnalyticsEvent;
  readonly opts: { clone: boolean; traverse: boolean };
  readonly raw: AnalyticsEvent;

  constructor(event: AnalyticsEvent, { clone = true, traverse = true } = {}) {
    this.opts = { clone, traverse };
    this.raw = copy(event);
    this.obj = clone ? copy(event) : event;
    this.obj.timestamp = toDate(event.timestamp) ?? new Date();
    if (traverse) {
      // SAFETY: Only date strings in open data change their type.
      this.obj = withDates(this.obj) as AnalyticsEvent;
    }
  }

  readonly field = (name: string): Value => this.#own(this.obj[name]);
  /** Read a dotted path. The first part can be a helper, such as "traits". */
  readonly proxy = (path: string): Value => {
    const [root = "", ...rest] = path.split(".");
    const helpers = new Map([
      ["context", () => this.options()],
      ["integrations", this.integrations],
      ["options", () => this.options()],
      ["properties", () => this.properties()],
      ["traits", () => this.traits()],
    ]);
    const source = helpers.get(root)?.() ?? this.field(root);
    return this.#own(rest.length ? findPath(source, rest.join(".")) : source);
  };
  readonly json = (): AnalyticsEvent => this.#own(this.obj);
  readonly rawEvent = () => this.raw;
  readonly type = () => this.obj.type;
  readonly action = this.type;
  readonly timestamp = () => this.obj.timestamp;
  readonly channel = () => this.field("channel");
  readonly messageId = () => this.obj.messageId;
  readonly anonymousId = () =>
    this.field("anonymousId") || this.field("sessionId");
  readonly sessionId = this.anonymousId;
  readonly userId = () => {
    const id = this.field("userId");
    return this.obj.type === "alias" ? id || this.field("to") : id;
  };
  readonly groupId = () =>
    this.obj.type === "group"
      ? this.field("groupId")
      : this.proxy("options.groupId");
  readonly previousId = () => this.field("previousId") || this.field("from");
  readonly from = this.previousId;
  readonly to = this.userId;

  /** The context, or what the event says about one destination. */
  readonly options = (integration?: string): Value => {
    const context = this.#own(fieldsOf(this.obj.options ?? this.obj.context));
    if (!integration) {
      return context;
    }
    if (!this.enabled(integration)) {
      return undefined;
    }
    const integrations = this.integrations();
    const own =
      integrations[integration] || findPath(integrations, integration);
    const value = isFields(own) ? own : findPath(context, integration);
    return isFields(value) ? value : {};
  };
  readonly context = this.options;

  readonly integrations = (): Fields =>
    fieldsOf(this.obj.integrations ?? this.options());
  readonly integration = (name: string) =>
    findPath(this.obj.integrations, name);
  readonly enabled = (name: string) => {
    const all = ["options.providers.all", "options.all", "integrations.all"]
      .map((path) => this.proxy(path))
      .find(isFlag);
    const integrations = this.integrations();
    if (Object.hasOwn(integrations, name)) {
      const own = integrations[name];
      return isFlag(own) ? own : true;
    }
    // Salesforce has to be named, because it creates records.
    return (all ?? true) && name !== "Salesforce";
  };
  readonly active = () => this.proxy("options.active") ?? true;

  readonly library = (): Fields => {
    const library = this.proxy("options.library");
    return isFields(library)
      ? library
      : {
          name: isText(library) && library ? library : "unknown",
          version: null,
        };
  };
  readonly device = () => {
    const device = fieldsOf(this.proxy("context.device"));
    const name = String(this.library().name);
    const system = ["android", "ios"].find((item) => name.includes(item));
    if (!device.type && system) {
      device.type = system;
    }
    return device;
  };
  readonly userAgent = () => this.proxy("context.userAgent");
  readonly timezone = () => this.proxy("context.timezone");
  readonly ip = () => this.proxy("context.ip");

  readonly category = () =>
    this.obj.type === "track"
      ? this.proxy("properties.category")
      : this.field("category");
  readonly name = (): Value => {
    switch (this.obj.type) {
      case "track": {
        return this.proxy("properties.name");
      }
      case "group": {
        return this.proxy("traits.name");
      }
      case "identify": {
        const [name, first, last] = [
          trimmed(this.proxy("traits.name")),
          this.firstName(),
          this.lastName(),
        ];
        return name ?? (first && last ? `${first} ${last}` : undefined);
      }
      default: {
        return this.field("name");
      }
    }
  };
  readonly fullName = () => {
    const [category, name] = [this.category(), this.name()];
    return name && category ? `${String(category)} ${String(name)}` : name;
  };
  /** The event name. Page and screen calls read "Viewed Docs Page". */
  readonly event = (name?: string) => {
    const { type } = this.obj;
    if (type !== "page" && type !== "screen") {
      return this.obj.event;
    }
    const label = type === "screen" ? "Screen" : "Page";
    return name ? `Viewed ${name} ${label}` : `Loaded a ${label}`;
  };

  /** The page or screen call as a track call with the full name. */
  readonly track = (name?: string) => {
    const event = this.json();
    event.event = this.event(name) ?? "";
    event.properties = this.properties();
    event.type = "track";
    return new Facade(event, this.opts);
  };
  /** The user of a track call as an identify call. */
  readonly identify = () => {
    const event = this.json();
    event.traits = this.traits();
    event.type = "identify";
    return new Facade(event, this.opts);
  };

  /** Event properties. Pass { ours: "theirs" } to rename or derive fields. */
  readonly properties = (aliases: Record<string, string> = {}): Fields => {
    const { category, name, properties, traits, type } = this.obj;
    if (type === "group") {
      return this.#own(fieldsOf(traits ?? properties));
    }
    const fields = this.#own(fieldsOf(properties));
    const viewed = type === "page" || type === "screen";
    if (viewed && category) {
      fields.category = category;
    }
    if (viewed && name) {
      fields.name = name;
    }
    return this.#renamed(fields, "properties", aliases, viewed);
  };

  /** User or group traits. Pass { ours: "theirs" } to rename or derive fields. */
  readonly traits = (aliases: Record<string, string> = {}): Fields => {
    const { type } = this.obj;
    const [source, id] = {
      group: () => [this.properties(), this.groupId()],
      identify: () => [this.field("traits"), this.userId()],
      other: () => [fieldsOf(this.options()).traits, this.userId()],
    }[type === "group" || type === "identify" ? type : "other"]();
    const traits = this.#own(fieldsOf(source));
    if (id) {
      traits.id = id;
    }
    return this.#renamed(traits, "traits", aliases, type === "identify");
  };

  readonly email = () => {
    const viewed = this.obj.type === "page" || this.obj.type === "screen";
    const paths = {
      group: ["traits.email"],
      identify: ["traits.email"],
      other: [
        viewed ? "context.traits.email" : "traits.email",
        "properties.email",
      ],
    };
    const { type } = this.obj;
    const direct = this.#first(
      ...paths[type === "group" || type === "identify" ? type : "other"]
    );
    if (direct) {
      return direct;
    }
    const id = type === "group" ? this.groupId() : this.userId();
    return isText(id) && emailPattern.test(id) ? id : undefined;
  };
  readonly username = () =>
    this.obj.type === "track"
      ? this.#first("traits.username", "properties.username") ||
        this.userId() ||
        this.sessionId()
      : this.proxy("traits.username");
  readonly uid = () => this.userId() || this.username() || this.email();
  readonly phone = () => this.#one("traits.phone");
  readonly phones = () => this.#many("traits.phone");
  readonly website = () => this.#one("traits.website");
  readonly websites = () => this.#many("traits.website");
  readonly address = () => this.proxy("traits.address");
  readonly avatar = () =>
    this.#first("traits.avatar", "traits.photoUrl", "traits.avatarUrl");
  readonly position = () => this.#first("traits.position", "traits.jobTitle");
  readonly gender = () => this.proxy("traits.gender");
  readonly birthday = () => this.proxy("traits.birthday");
  readonly age = () => {
    const age = this.proxy("traits.age");
    const birthday = this.birthday();
    if (isPresent(age) || !(birthday instanceof Date)) {
      return age;
    }
    return new Date().getFullYear() - birthday.getFullYear();
  };
  readonly created = () =>
    toDate(
      this.obj.type === "group"
        ? this.#first("traits.createdAt", "traits.created")
        : this.#first("traits.created", "traits.createdAt")
    );
  readonly companyCreated = () =>
    toDate(this.#first("traits.company.created", "traits.company.createdAt"));
  readonly companyName = () => this.proxy("traits.company.name");
  readonly industry = () => this.proxy("traits.industry");
  readonly employees = () => this.proxy("traits.employees");
  readonly description = () =>
    this.obj.type === "track"
      ? this.proxy("properties.description")
      : this.#first("traits.description", "traits.background");
  readonly firstName = () =>
    trimmed(this.proxy("traits.firstName")) ??
    trimmed(this.proxy("traits.name"))?.split(" ").at(0);
  readonly lastName = () => {
    const own = trimmed(this.proxy("traits.lastName"));
    const name = trimmed(this.proxy("traits.name")) ?? "";
    const gap = name.indexOf(" ");
    return own ?? (gap === -1 ? undefined : name.slice(gap).trim());
  };

  readonly revenue = () => {
    const revenue = this.proxy("properties.revenue");
    return amountOf(
      !revenue && orderPattern.test(this.obj.event ?? "")
        ? this.total()
        : revenue
    );
  };
  readonly cents = () => {
    const revenue = this.revenue();
    return revenue === undefined ? this.value() || 0 : revenue * 100;
  };
  readonly value = () => this.proxy("properties.value");
  readonly total = () => this.proxy("properties.total");
  readonly tax = () => this.proxy("properties.tax");
  readonly shipping = () => this.proxy("properties.shipping");
  readonly discount = () => this.proxy("properties.discount");
  readonly subtotal = (): Value => {
    const subtotal = this.proxy("properties.subtotal");
    const total = this.total();
    if (subtotal || !total) {
      return subtotal || this.revenue() || 0;
    }
    return (
      amount(total) -
      amount(this.tax()) -
      amount(this.shipping()) +
      amount(this.discount())
    );
  };
  readonly products = () => {
    const products = this.proxy("properties.products");
    return Array.isArray(products)
      ? products.filter((product) => product !== null)
      : [];
  };
  readonly currency = () => fieldsOf(this.obj.properties).currency || "USD";
  readonly quantity = () => fieldsOf(this.obj.properties).quantity || 1;
  readonly coupon = () => this.proxy("properties.coupon");
  readonly id = () => this.proxy("properties.id");
  readonly plan = () => this.proxy("properties.plan");
  readonly price = () => this.proxy("properties.price");
  readonly repeat = () => this.proxy("properties.repeat");
  readonly sku = () => this.proxy("properties.sku");
  readonly cartId = () => this.#property("cart_id", "cartId");
  readonly checkoutId = () => this.#property("checkout_id", "checkoutId");
  readonly couponId = () => this.#property("coupon_id", "couponId");
  readonly orderId = () => this.#property("id", "order_id", "orderId");
  readonly paymentId = () => this.#property("payment_id", "paymentId");
  readonly paymentMethod = () =>
    this.#property("payment_method", "paymentMethod");
  readonly productId = () => this.#property("product_id", "productId");
  readonly promotionId = () => this.#property("promotion_id", "promotionId");
  readonly reviewId = () => this.#property("review_id", "reviewId");
  readonly shippingMethod = () =>
    this.#property("shipping_method", "shippingMethod");
  readonly wishlistId = () => this.#property("wishlist_id", "wishlistId");

  readonly query = () => this.proxy("options.query");
  readonly path = () => this.proxy("properties.path");
  readonly title = () => this.proxy("properties.title");
  readonly url = () => this.proxy("properties.url");
  readonly referrer = () =>
    this.#first(
      "context.referrer.url",
      "context.page.referrer",
      "properties.referrer"
    );

  #own<Item extends Value>(value: Item): Item {
    return this.opts.clone ? copy(value) : value;
  }

  /** The first path that holds anything but an empty value. */
  #first(...paths: string[]): Value {
    let value: Value;
    for (const path of paths) {
      value = this.proxy(path);
      if (value) {
        break;
      }
    }
    return value;
  }
  #property(...names: string[]) {
    return this.#first(...names.map((name) => `properties.${name}`));
  }
  #one(path: string) {
    const several = this.proxy(`${path}s`);
    return (
      this.proxy(path) || (Array.isArray(several) ? several[0] : undefined)
    );
  }
  #many(path: string) {
    const several = this.proxy(`${path}s`);
    const single = this.proxy(path);
    if (Array.isArray(several)) {
      return several;
    }
    return single ? [single] : [];
  }

  #helper(name: string) {
    if (orderHelpers.has(name) && this.obj.type !== "track") {
      return;
    }
    const members = new Map<string, Value | (() => Value)>(
      Object.entries(this)
    );
    return members.get(name);
  }
  /** Rename fields. A helper with the wanted name supplies its value. */
  #renamed(
    fields: Fields,
    place: string,
    aliases: Record<string, string>,
    keepsSame: boolean
  ) {
    for (const [name, alias] of Object.entries(aliases)) {
      const helper: Value | (() => Value) =
        name in this ? this.#helper(name) : undefined;
      const value =
        (isCallable<() => Value>(helper) ? helper() : undefined) ??
        this.proxy(`${place}.${name}`);
      if (isPresent(value)) {
        fields[alias] = value;
        if (!keepsSame || alias !== name) {
          Reflect.deleteProperty(fields, name);
        }
      }
    }
    return fields;
  }
}
