import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { HubClient } from "./client.js";
import { Query } from "./queries.js";
import { readQuestions } from "./questions.js";
import { quietly } from "./quietly.js";
import type { HubSession } from "./session.js";
import type { HubSettings } from "./settings.js";
import type { Shop } from "./shops/shop.js";

export type QueryName =
  | "cartPopover"
  | "contentBlocks"
  | "coupons"
  | "favorites"
  | "loyalty"
  | "orders"
  | "pageQuestions"
  | "profile"
  | "questions"
  | "recentlyViewed"
  | "recentOrders"
  | "recommendations"
  | "reviews"
  | "smsEnabled"
  | "tracking";

/** The data of the visitor, shared by all parts of the hub. */
export class HubStore {
  /** Set by the list of favorites, which keeps those of guests in the browser. */
  readFavorites: (() => Promise<Value>) | undefined;
  private readonly named = new Map<string, Query>();
  private readonly queries: Record<QueryName, Query>;
  private readonly session: HubSession;

  constructor(
    client: HubClient,
    session: HubSession,
    settings: HubSettings,
    shop: Shop
  ) {
    this.session = session;
    const { account } = client;
    /** The recommendations go with what is in the cart. */
    const inCart = async (): Promise<Record<string, string>> => {
      const cart = await quietly(shop.readCart());
      const ids =
        cart?.lines.map(({ product }) => product).filter(Boolean) ?? [];
      return ids.length > 0 ? { cart_product_ids: ids.join(",") } : {};
    };
    const isMember = () => session.standing === "member";
    const mine = (path: string) => new Query(() => client.mine(path));
    /** Guests get what everybody may see. */
    const open = (path: string, publicPath: string) =>
      new Query(() =>
        session.standing === "guest"
          ? client.ask(publicPath, { service: "public" })
          : client.mine(path)
      );
    this.queries = {
      cartPopover: mine("add-to-cart-popover"),
      contentBlocks: open("content-blocks", `content-blocks/${account}`),
      coupons: open("coupons", `coupons?company_id=${account}`),
      favorites: new Query(async () => await this.readFavorites?.()),
      loyalty: new Query(() => client.appStatus("loyalty")),
      orders: mine("orders?cursor="),
      pageQuestions: new Query(() => readQuestions(client, true)),
      profile: mine("profile"),
      questions: new Query(() => readQuestions(client, false)),
      recentOrders: new Query(async () =>
        isMember() ? await client.mine("recent_orders") : undefined
      ),
      recentlyViewed: mine("recently-viewed-products"),
      recommendations: new Query(async () => {
        const call = { search: await inCart() };
        return session.standing === "guest"
          ? client.ask(`product-recommendations/${account}/anonymous`, call)
          : client.mine("product-recommendations", call);
      }),
      reviews: new Query(async () =>
        isMember() && settings.section("reviews").enabled
          ? await client.askAsMember("reviews/review-requests")
          : undefined
      ),
      smsEnabled: new Query(async () =>
        isMember()
          ? await client.ask(`sms-enabled/${account}`, { service: "public" })
          : undefined
      ),
      tracking: new Query(() => client.appStatus("wismo")),
    };
  }

  get(name: QueryName) {
    return this.queries[name];
  }

  /** Data with a key of its own, such as one order. */
  keyed(key: string, read: () => Promise<Value>) {
    const query = this.named.get(key) ?? new Query(read);
    this.named.set(key, query);
    return query;
  }

  /** Somebody else uses the hub now. */
  reset() {
    this.named.clear();
    for (const query of Object.values(this.queries)) {
      query.reset();
    }
  }

  get profile(): Fields {
    return fieldsOf(this.queries.profile.data);
  }

  /** What to call the visitor. */
  get name() {
    const { profile } = this;
    const { person } = this.session;
    const first =
      textOf(person.name)?.split(" ")[0] ?? textOf(person.firstName);
    return (
      first ||
      [textOf(profile.firstName), textOf(profile.lastName)]
        .filter(Boolean)
        .join(" ") ||
      undefined
    );
  }

  get recentOrders() {
    return listOf(this.queries.recentOrders.data).map(fieldsOf);
  }
}
