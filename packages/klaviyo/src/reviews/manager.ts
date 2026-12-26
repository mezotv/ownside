import { every, exposeGlobal, later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { isFields, listOf, numberOf, parseFields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { loadFonts } from "../forms/fonts.js";
import { nestedController } from "../forms/scope.js";
import { readReply } from "../replies.js";
import type { Tracker } from "../tracker.js";
import { buildBadge } from "./badge.js";
import { Batch } from "./batch.js";
import { buildCarousel } from "./carousel.js";
import type { ListContext } from "./context.js";
import { FilterStore } from "./filters.js";
import { buildList } from "./list.js";
import type { Part } from "./list.js";
import { Look } from "./look.js";
import type { Kind } from "./look.js";
import { firstSubtype, linkedReview } from "./panel.js";
import { Reporter } from "./reporter.js";
import { ReviewService } from "./service.js";
import { addSnippet } from "./snippet.js";
import { createBaseSheet, setVariables } from "./styles.js";
import { openWriting } from "./submission.js";
import type { Submission } from "./submission.js";

export interface ReviewsOptions {
  /**
   * Where customers write. "tab" opens a page of Klaviyo in a new tab.
   * "frame" shows that page in a frame if the account allows it.
   */
  submission?: Submission;
}

type Host = Window & {
  Shopify?: Fields;
  klReviewsObject?: { renderWidgets: () => Promise<void> };
};
/** A block that is on the page. */
interface Block {
  batch: Batch;
  controller: AbortController;
}

const brands = ["fulfilled", "klaviyo"];
const listSelector = brands
  .flatMap((brand) =>
    ["all", "summary", "list"].map((part) => `#${brand}-reviews-${part}`)
  )
  .join(", ");
const starSelector = brands
  .map((brand) => `.${brand}-star-rating-widget`)
  .join(", ");
const carouselSelector = brands
  .map((brand) => `#${brand}-featured-reviews-carousel`)
  .join(", ");
const anySelector = [listSelector, starSelector, carouselSelector].join(", ");

const secondLook = 5000;
const cartInterval = 60_000;
const firstPageSize = 5;

const emptyPlaces = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (place) => place.childElementCount === 0
  );
const idsOf = (places: readonly HTMLElement[]) => [
  ...new Set(
    places.map((place) => place.dataset.id).filter((id) => id !== undefined)
  ),
];
const partOf = ({ id }: HTMLElement): Part => {
  if (id.includes("summary")) {
    return "summary";
  }
  return id.includes("list") ? "list" : "all";
};

const languageOf = (places: readonly HTMLElement[]) =>
  places.map((place) => place.getAttribute("lang")).find(Boolean) ?? undefined;

/** Shows ratings, reviews and picked reviews where the shop left a place for them. */
export class ReviewManager {
  private readonly blocks = new Map<HTMLElement, Block>();
  private cartBatch: Batch | undefined;
  private isBusy = false;
  private isWaiting = false;
  private readonly options: ReviewsOptions;
  private readonly reporter: Reporter;
  private readonly service: ReviewService;
  private readonly sheets = new Map<Kind, CSSStyleSheet>();
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;
  /** Places that stayed empty. They get another chance only on request. */
  private readonly tried = new WeakSet<HTMLElement>();

  constructor(tracker: Tracker, signal: AbortSignal, options: ReviewsOptions) {
    this.tracker = tracker;
    this.signal = signal;
    this.options = options;
    this.service = new ReviewService(signal, tracker.account);
    this.reporter = new Reporter(signal, tracker.account);
  }

  start() {
    const { signal } = this;
    const host: Host = window;
    const render = () => {
      void this.render();
    };
    void loadFonts(signal, this.tracker.account);
    this.adopt(createBaseSheet());
    const restore = exposeGlobal(host, "klReviewsObject", {
      renderWidgets: () => this.render(),
    });
    signal.addEventListener(
      "abort",
      () => {
        restore();
        for (const place of this.blocks.keys()) {
          this.remove(place);
        }
      },
      { once: true }
    );
    this.watch(render);
    render();
    later(signal, secondLook, render);
  }

  private watch(render: () => void) {
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        for (const place of this.blocks.keys()) {
          if (!place.isConnected) {
            this.remove(place);
          }
        }
        if (emptyPlaces(anySelector).some((place) => !this.tried.has(place))) {
          render();
        }
      });
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    this.signal.addEventListener(
      "abort",
      () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
      },
      { once: true }
    );
  }

  private adopt(sheet: CSSStyleSheet) {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    this.signal.addEventListener(
      "abort",
      () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (item) => item !== sheet
        );
      },
      { once: true }
    );
  }

  private remove(place: HTMLElement) {
    const block = this.blocks.get(place);
    if (block) {
      block.batch.flush();
      block.controller.abort();
      this.blocks.delete(place);
      place.replaceChildren();
    }
  }

  /** Fill all places that are still empty. */
  async render() {
    const places = emptyPlaces(anySelector);
    if (this.signal.aborted || places.length === 0) {
      return;
    }
    if (this.isBusy) {
      this.isWaiting = true;
      return;
    }
    this.isBusy = true;
    for (const place of places) {
      this.tried.add(place);
    }
    try {
      const account = await this.service.readSettings(languageOf(places));
      if (isFields(account.i18n) && Array.isArray(account.widgets)) {
        await Promise.allSettled([
          this.renderStars(account),
          ...idsOf(emptyPlaces(listSelector)).map((id, index) =>
            this.renderList(account, id, index === 0)
          ),
          this.renderCarousel(account),
        ]);
      }
    } catch {
      // The places stay empty when the settings do not load.
    }
    this.isBusy = false;
    if (this.isWaiting) {
      this.isWaiting = false;
      await this.render();
    }
  }

  private createLook(kind: Kind, account: Fields, shop?: Fields) {
    const look = new Look(kind, account, shop);
    let sheet = this.sheets.get(kind);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      this.sheets.set(kind, sheet);
      this.adopt(sheet);
    }
    setVariables(sheet, look.variables());
    return look;
  }

  private place(
    place: HTMLElement,
    build: (batch: Batch, signal: AbortSignal) => HTMLElement
  ) {
    const controller = nestedController(this.signal);
    const batch = new Batch(this.reporter, controller.signal);
    this.blocks.set(place, { batch, controller });
    this.tried.delete(place);
    place.replaceChildren(build(batch, controller.signal));
    this.watchCart(batch);
  }

  private async renderStars(account: Fields) {
    const places = emptyPlaces(starSelector);
    const ids = idsOf(places);
    if (ids.length === 0) {
      return;
    }
    const products = await this.service.readProducts(ids);
    if (this.signal.aborted) {
      return;
    }
    const look = this.createLook("stars", account);
    const listId = document.querySelector(listSelector)?.id;
    for (const place of places) {
      const product = products.find(
        ({ external_id: id }) => id === place.dataset.id
      );
      if (product) {
        const isHidden =
          look.read("display_with_zero_stars") === false &&
          !numberOf(product.review_count);
        this.place(place, (batch) =>
          isHidden
            ? element("div")
            : buildBadge({ batch, listId, look }, product)
        );
      }
    }
    // Klaviyo goes by the first place on the page.
    const first = document.querySelector<HTMLElement>(starSelector);
    if (first && this.blocks.has(first)) {
      this.reporter.hydrate("hydrate.stars");
    }
  }

  private async renderList(account: Fields, id: string, isFirst: boolean) {
    const isAll = id === "all";
    const page = await this.service.readPage(id, {
      limit: firstPageSize,
      reviewId: linkedReview(),
      subtype: firstSubtype(new Look("reviews", account), isAll),
    });
    if (this.signal.aborted) {
      return;
    }
    const look = this.createLook("reviews", account, page.shop);
    const isHidden =
      !isAll &&
      look.read("display_with_zero_stars") === false &&
      page.reviews.length === 0;
    for (const place of emptyPlaces(listSelector)) {
      if (place.dataset.id === id) {
        this.place(place, (batch, signal) =>
          isHidden
            ? element("div")
            : buildList(
                this.createContext(batch, look, signal, isAll),
                page,
                partOf(place)
              )
        );
      }
    }
    this.reporter.hydrate("hydrate.reviews");
    const { product, shop } = page;
    const count = numberOf(product?.review_count) ?? 0;
    if (isFirst && shop?.rich_snippets_enabled && product && count > 0) {
      const isShopify = shop.integration_service_key === "shopify";
      addSnippet(this.signal, product, isShopify);
    }
  }

  private createContext(
    batch: Batch,
    look: Look,
    signal: AbortSignal,
    isAll: boolean
  ): ListContext {
    const { options, service, tracker } = this;
    return {
      batch,
      filters: new FilterStore(),
      isAll,
      look,
      service,
      signal,
      write(kind, productId) {
        openWriting(kind, {
          base: service.pages,
          company: tracker.account,
          look,
          productId,
          signal,
          submission: options.submission ?? "tab",
          token: tracker.identity.exchangeId,
        });
      },
    };
  }

  private async renderCarousel(account: Fields) {
    if (emptyPlaces(carouselSelector).length === 0) {
      return;
    }
    const reviews = await this.service.readFeatured();
    if (this.signal.aborted) {
      return;
    }
    const look = this.createLook("featured", account);
    for (const place of emptyPlaces(carouselSelector)) {
      this.place(place, (batch, signal) =>
        buildCarousel({ batch, look, signal }, reviews)
      );
    }
    this.reporter.hydrate("hydrate.featured");
  }

  /** Klaviyo wants to know which products a reader of reviews buys. */
  private watchCart(batch: Batch) {
    const host: Host = window;
    if (this.cartBatch || !isFields(host.Shopify)) {
      return;
    }
    this.cartBatch = batch;
    const check = () => {
      void this.readCart(batch);
    };
    check();
    every(this.signal, cartInterval, check);
  }

  private async readCart(batch: Batch) {
    try {
      const response = await fetch(`${location.origin}/cart.js`, {
        signal: this.signal,
      });
      const cart = response.ok
        ? parseFields(await readReply(response))
        : undefined;
      for (const item of listOf(cart?.items).filter(isFields)) {
        this.reporter.addToCart(batch, {
          currency: cart?.currency,
          price: item.price,
          product_id: item.product_id,
          variant_id: item.variant_id,
        });
      }
    } catch {
      // The next check can work again.
    }
  }
}
