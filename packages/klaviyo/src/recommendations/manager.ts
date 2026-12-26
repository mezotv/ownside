import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import { readShop } from "../hub/page.js";
import { HubReporter } from "../hub/reporter.js";
import { isPreview, readToken, recognition } from "../hub/visitor.js";
import type { Tracker } from "../tracker.js";
import type { CardContext } from "./card.js";
import { Favorites } from "./favorites.js";
import type { Product } from "./products.js";
import { RecommendationReport } from "./report.js";
import { RecommendationService } from "./service.js";
import type { Slot } from "./service.js";
import { isVisibleTo, readDesign } from "./settings.js";
import type { Design } from "./settings.js";
import { buildView } from "./shelf-view.js";
import { styles } from "./styles.js";

export interface RecommendationsOptions {
  /**
   * Let visitors mark favorites if the account shows them. Klaviyo enables this per
   * account together with its Customer Hub.
   */
  favorites?: boolean;
}

const selector = ".klaviyo-product-recs-slot";

const slotOf = (place: HTMLElement): Slot => ({
  anchor: place.dataset.productId || undefined,
  entry: place.dataset.recsEntryId?.trim() || undefined,
  pageType: place.dataset.pageType || undefined,
});

/** Shows recommended products where the shop left a place for them. */
export class RecommendationManager {
  private readonly options: RecommendationsOptions;
  private readonly seen = new WeakSet<HTMLElement>();
  private readonly service: RecommendationService;
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(
    tracker: Tracker,
    signal: AbortSignal,
    options: RecommendationsOptions
  ) {
    this.options = options;
    this.service = new RecommendationService(tracker, signal);
    this.signal = signal;
    this.tracker = tracker;
  }

  async start() {
    const { service, signal, tracker } = this;
    const [settings, texts] = await Promise.all([
      service.readSettings(),
      service.readTexts(),
    ]);
    if (signal.aborted || !settings) {
      return;
    }
    const own = fieldsOf(settings.embeddedProductRecs);
    if (readShop().isDesign) {
      if (settings.embeddedProductRecs) {
        await this.showExamples(readDesign(settings, texts));
      }
      return;
    }
    const usesRecognition =
      fieldsOf(settings.general).isIdentifiedStateEnabled !== false;
    if (
      !own.enabled ||
      !isVisibleTo(own.onsiteVisibility, this.visitor(usesRecognition))
    ) {
      this.eachPlace((place) => this.hide(place));
      return;
    }
    const design = readDesign(settings, texts);
    const reporter = new HubReporter(tracker, signal);
    const favorites = this.createFavorites(own);
    this.addStyles(design);
    this.eachPlace((place) => {
      void this.fill(place, { design, favorites, reporter, usesRecognition });
    });
  }

  private visitor(usesRecognition: boolean) {
    if (readToken()) {
      return "logged-in";
    }
    return usesRecognition && recognition(this.tracker)
      ? "identified"
      : "anonymous";
  }

  private createFavorites(settings: Fields) {
    if (!this.options.favorites || !settings.showFavorites) {
      return;
    }
    const favorites = new Favorites(this.tracker, this.signal);
    favorites.follow();
    return { list: favorites, loaded: favorites.load() };
  }

  private addStyles({ css }: Design) {
    const own = new CSSStyleSheet();
    own.replaceSync(styles);
    const custom = new CSSStyleSheet();
    custom.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, own, custom];
    this.signal.addEventListener(
      "abort",
      () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (sheet) => sheet !== own && sheet !== custom
        );
      },
      { once: true }
    );
  }

  /** Call the task for each place, also for those that come later. */
  private eachPlace(task: (place: HTMLElement) => void) {
    const look = () => {
      for (const place of document.querySelectorAll<HTMLElement>(selector)) {
        if (!this.seen.has(place)) {
          this.seen.add(place);
          task(place);
        }
      }
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    this.signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }

  /** Change the look of a place until consent ends. */
  private paint(
    place: HTMLElement,
    values: readonly (readonly [name: string, value: string])[]
  ) {
    const { style } = place;
    const before = values.map(([name]) => ({
      name,
      priority: style.getPropertyPriority(name),
      value: style.getPropertyValue(name),
    }));
    for (const [name, value] of values) {
      style.setProperty(name, value);
    }
    this.signal.addEventListener(
      "abort",
      () => {
        for (const { name, priority, value } of before) {
          style.removeProperty(name);
          if (value) {
            style.setProperty(name, value, priority);
          }
        }
        if (style.length === 0) {
          place.removeAttribute("style");
        }
      },
      { once: true }
    );
  }

  private hide(place: HTMLElement) {
    this.paint(place, [["display", "none"]]);
  }

  private show(
    place: HTMLElement,
    context: CardContext,
    heading: string,
    products: readonly Product[]
  ) {
    this.paint(
      place,
      context.design.variables.map(
        ([name, value]) => [`--kl-recs-${name}`, value] as const
      )
    );
    place.replaceChildren(buildView(context, heading, products));
    this.signal.addEventListener("abort", () => place.replaceChildren(), {
      once: true,
    });
  }

  private async fill(
    place: HTMLElement,
    {
      design,
      favorites,
      reporter,
      usesRecognition,
    }: {
      design: Design;
      favorites: ReturnType<RecommendationManager["createFavorites"]>;
      reporter: HubReporter;
      usesRecognition: boolean;
    }
  ) {
    const slot = slotOf(place);
    const [selection] = await Promise.all([
      this.service.readProducts(slot, usesRecognition),
      favorites?.loaded,
    ]);
    if (this.signal.aborted) {
      return;
    }
    const products = selection.products
      .filter(({ id, image }) => image && id !== slot.anchor)
      .slice(0, design.most);
    if (products.length === 0) {
      this.hide(place);
      return;
    }
    // This cleans the address of the page, which links are resolved against.
    isPreview();
    const report = new RecommendationReport(reporter, slot, {
      ...selection,
      products,
    });
    this.show(
      place,
      { design, favorites: favorites?.list, report, signal: this.signal },
      (slot.entry && selection.heading) || design.labels.heading,
      products
    );
    report.served();
  }

  /** The theme editor of Shopify shows products of the store as an example. */
  private async showExamples(design: Design) {
    const examples = await this.service.readExamples();
    if (this.signal.aborted) {
      return;
    }
    this.addStyles(design);
    this.eachPlace((place) => {
      const products = examples
        .filter(({ id, image }) => image && id !== place.dataset.productId)
        .slice(0, design.most);
      if (products.length > 0) {
        this.show(
          place,
          {
            design,
            favorites: undefined,
            report: undefined,
            signal: this.signal,
          },
          design.labels.heading,
          products
        );
      }
    });
  }
}
