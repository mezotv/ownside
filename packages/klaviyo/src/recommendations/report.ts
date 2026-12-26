import type { Fields } from "@ownside/core/values";

import { isMobile } from "../forms/device.js";
import { readShop } from "../hub/page.js";
import type { HubReporter } from "../hub/reporter.js";
import { hubClient } from "../hub/visitor.js";
import type { Product, Variant } from "./products.js";
import { placementOf } from "./service.js";
import type { Selection, Slot } from "./service.js";

const names = {
  embeddedRecsAddedToCart: "embedded_recs_added_to_cart",
  embeddedRecsClicked: "embedded_recs_clicked",
  embeddedRecsServed: "embedded_recs_served",
} as const;

const describe = (product: Product, variant: Variant | undefined): Fields => ({
  "Image URL": product.data.imageUrl,
  Product: product.data,
  "Product ID": product.data.id,
  "Product Name": product.data.name,
  "Product URL": product.data.link,
  Variant: variant?.data,
  "Variant ID": variant?.data.id,
  "Variant Name": variant?.data.title,
  "View Source": "Embedded product recommendations",
});

const served = new Set<string>();

/** Reports of one place, so that Klaviyo learns which products help. */
export class RecommendationReport {
  private readonly reporter: HubReporter;
  private readonly selection: Selection;
  private readonly shown: Fields[string][];
  private readonly slot: Slot;

  constructor(reporter: HubReporter, slot: Slot, selection: Selection) {
    this.reporter = reporter;
    this.selection = selection;
    this.shown = selection.products.map(({ data }) => data.id);
    this.slot = slot;
  }

  private count(metric: keyof typeof names, details: Fields) {
    const { requestId, source } = this.selection;
    this.reporter.send("embedded-product-recs", [
      {
        event_details: {
          anchor_product_id: this.slot.anchor,
          client_id: hubClient(this.reporter.signal),
          device_type: isMobile() ? "MOBILE" : "DESKTOP",
          page_url: location.href,
          placement: placementOf(this.slot),
          recommendation_source: source,
          request_id: requestId,
          ...details,
        },
        log_to_metrics_service: true,
        log_to_s3: false,
        log_to_statsd: true,
        metric,
        metric_service_event_name: names[metric],
      },
    ]);
  }

  /** What the recommendation service learns from. */
  private context(type: "cart_add" | "click", product: Product, about: Fields) {
    this.reporter.track("Recommendation Context", {
      ...about,
      __platform__: true,
      event_type: type,
      product_id: product.data.id,
      recommendation_source: this.selection.source,
      request_id: this.selection.requestId,
      shown_product_ids: this.shown,
      surface: "onsite",
      timestamp: new Date().toISOString(),
    });
  }

  served() {
    const { requestId, source } = this.selection;
    const key = String(requestId || this.shown.join(","));
    if (this.shown.length === 0 || served.has(key)) {
      return;
    }
    served.add(key);
    this.reporter.track("Served Product Recommendations", {
      __platform__: true,
      event_type: "served",
      recommendation_source: source,
      request_id: requestId,
      shown_product_ids: this.shown,
      surface: "onsite",
      timestamp: new Date().toISOString(),
    });
    this.count("embeddedRecsServed", { shown_product_ids: this.shown });
  }

  clicked(product: Product, variant: Variant | undefined) {
    const about = describe(product, variant);
    this.reporter.track("Customer Hub Clicked Product", about);
    this.context("click", product, about);
    this.count("embeddedRecsClicked", {
      product_id: product.data.id,
      variant_id: variant?.data.id,
    });
  }

  added(product: Product, variant: Variant) {
    const about = { ...describe(product, variant), $value: variant.price };
    this.reporter.track("Customer Hub Clicked Add to Cart", about);
    this.context("cart_add", product, about);
    this.count("embeddedRecsAddedToCart", {
      currency: variant.currency ?? readShop().currency,
      product_id: product.data.id,
      value: Number(variant.price),
      variant_id: variant.data.id,
    });
  }
}
