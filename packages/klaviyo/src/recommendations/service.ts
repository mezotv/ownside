import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { camelize, idOf } from "../forms/data.js";
import { readShop, salesforceSite } from "../hub/page.js";
import { hubClient, readToken, recognition } from "../hub/visitor.js";
import { readReply } from "../replies.js";
import type { Tracker } from "../tracker.js";
import { readProduct, readShopProducts } from "./products.js";
import type { Product } from "./products.js";

const hub = "https://atlas-app.services.klaviyo.com/api/onsite";
const open = "https://fast.a.klaviyo.com/atlas/api/public";
const json = { "Content-Type": "application/json" };
const accepted = 202;
const refused = new Set([401, 403]);

const pages = new Map([
  ["article", "article_page"],
  ["blog", "blog_page"],
  ["cart", "cart_page"],
  ["collection", "collection_page"],
  ["index", "home_page"],
  ["list-collections", "collection_list_page"],
  ["metaobject", "metaobject_page"],
  ["page", "content_page"],
  ["search", "search_page"],
]);

/** The place on the page that asks for products. */
export interface Slot {
  /** The product of the page. It is not recommended itself. */
  anchor: string | undefined;
  entry: string | undefined;
  pageType: string | undefined;
}
export interface Selection {
  heading: string | undefined;
  products: Product[];
  requestId: Value;
  source: Value;
}
interface Attempt {
  headers: Record<string, string>;
  path: string;
}

const nothing: Selection = {
  heading: undefined,
  products: [],
  requestId: null,
  source: null,
};

export const placementOf = ({ anchor, pageType }: Slot) =>
  anchor
    ? "product_detail_page"
    : (pages.get(pageType ?? "") ?? "non_product_page");

const visitorHeaders = (signal: AbortSignal) => {
  const { country, locale } = readShop();
  const entries = [
    ["X-User-Locale", locale],
    ["X-User-Country", country],
    ["X-Klaviyo-SFCC-Site-Id", salesforceSite()],
    ["X-Klaviyo-Onsite-Client-Id", hubClient(signal)],
  ] as const;
  return {
    ...json,
    ...Object.fromEntries(
      entries.flatMap(([name, value]) => (value ? [[name, value]] : []))
    ),
  };
};

/** Languages with a text of their own per region. */
const regional = new Set(["es-MX", "pt-PT"]);
const languageOf = () => {
  const { country, locale } = readShop();
  if (!locale) {
    return;
  }
  const full =
    !locale.includes("-") && country ? `${locale}-${country}` : locale;
  return regional.has(full) ? full : full.split("-")[0];
};

/** Reads the settings of the account and the products for this visitor. */
export class RecommendationService {
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(tracker: Tracker, signal: AbortSignal) {
    this.signal = signal;
    this.tracker = tracker;
  }

  private async read(url: string, headers?: Record<string, string>) {
    const { signal } = this;
    const response = await fetch(url, { signal, ...(headers && { headers }) });
    return { response, text: await readReply(response) };
  }

  private async readPublic(path: string) {
    try {
      const { text } = await this.read(`${open}/${path}`);
      return fieldsOf(camelize(parseFields(text)));
    } catch {
      // The products can do without texts, and stay away without settings.
    }
  }

  readSettings() {
    return this.readPublic(`settings/${this.tracker.account}`);
  }

  async readTexts() {
    const language = languageOf();
    return language
      ? await this.readPublic(`l10n/${this.tracker.account}/${language}`)
      : undefined;
  }

  private async cartProducts() {
    const { root } = readShop();
    if (!root) {
      return [];
    }
    try {
      const { response, text } = await this.read(`${root}cart.js`, json);
      return response.ok
        ? listOf(parseFields(text)?.items)
            .map((item) => idOf(fieldsOf(item).product_id))
            .filter(Boolean)
        : [];
    } catch {
      return [];
    }
  }

  /** Ask as the customer first. The next attempt helps when a session has ended. */
  private async attempt([first, ...rest]: Attempt[]): Promise<Selection> {
    if (!first) {
      return nothing;
    }
    const { response, text } = await this.read(
      `${hub}/v2/${first.path}`,
      first.headers
    );
    if (response.status === accepted) {
      return nothing;
    }
    if (!response.ok) {
      return refused.has(response.status) ? this.attempt(rest) : nothing;
    }
    const reply = fieldsOf(camelize(parseFields(text)));
    const metadata = fieldsOf(reply.metadata);
    return {
      heading: textOf(metadata.heading)?.trim() || undefined,
      products: listOf(reply.recommendations).map(readProduct),
      requestId: metadata.requestId ?? null,
      source: metadata.recommendationSource ?? null,
    };
  }

  /** Products for one place. A recognized visitor gets personal ones if the account allows it. */
  async readProducts(slot: Slot, usesRecognition: boolean) {
    const { account } = this.tracker;
    const cart = await this.cartProducts();
    const query = new URLSearchParams({
      ...(cart.length > 0 && { cart_product_ids: cart.join(",") }),
      ...(slot.anchor && { anchor_product_id: slot.anchor }),
      placement: placementOf(slot),
      ...(slot.entry && { recs_entry_id: slot.entry }),
    }).toString();
    const headers = visitorHeaders(this.signal);
    const token = readToken();
    const fingerprint = usesRecognition ? recognition(this.tracker) : undefined;
    const attempts = [
      token && {
        headers: { ...headers, Authorization: `Bearer ${token}` },
        path: `product-recommendations?${query}`,
      },
      fingerprint && {
        headers: { ...headers, "x-klaviyo-fingerprint": fingerprint },
        path: `product-recommendations/${account}/identified?${query}`,
      },
      {
        headers,
        path: `product-recommendations/${account}/anonymous?${query}`,
      },
    ]
      .filter(isPresent)
      .filter((item) => item !== "");
    try {
      return await this.attempt(attempts);
    } catch {
      return nothing;
    }
  }

  /** Products of the store itself. The theme editor shows them as an example. */
  async readExamples(count = 12) {
    const root = readShop().root ?? "/";
    try {
      const { response, text } = await this.read(
        `${root}products.json?limit=${count}`,
        json
      );
      const reply: Fields | undefined = parseFields(text);
      return response.ok ? readShopProducts(reply, root) : [];
    } catch {
      return [];
    }
  }
}
