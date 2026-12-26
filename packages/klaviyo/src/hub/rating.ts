import { readStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Product } from "../recommendations/products.js";
import { designPath, drawn } from "../reviews/icons.js";
import { ReviewService, pageCountry } from "../reviews/service.js";
import type { Hub } from "./context.js";
import { drawIcon } from "./icons.js";
import { live } from "./live.js";
import { box } from "./parts.js";

const most = 5;
interface Rating {
  count: number;
  stars: number;
}
const rate = (count: Value, stars: Value): Rating => ({
  count: Number(count) || 0,
  stars: Number(stars) || 0,
});

/** The rating that the store keeps with a product, for the app that collects reviews. */
const fromStore = (provider: Value, notes: Fields): Rating => {
  switch (provider) {
    case "LOOX":
    case "OKENDO":
    case "YOTPO": {
      const { count, rating } = fieldsOf(notes[provider.toLowerCase()]);
      return rate(count, rating);
    }
    case "FERA":
    case "JUDGEME": {
      const { rating, rating_count: count } = fieldsOf(notes.reviews);
      return rate(count, fieldsOf(rating).value);
    }
    case "JUNIP": {
      const { rating_average: stars, rating_count: count } = fieldsOf(
        notes.junip
      );
      return rate(count, stars);
    }
    default: {
      return rate(0, 0);
    }
  }
};

const drawingOf = (design: Value, size: number) => {
  if (design === "circle") {
    return drawIcon("circle", size, true);
  }
  const path = designPath(design);
  if (!path) {
    return drawIcon("star", size, true);
  }
  const node = document.createElement("span");
  node.className = "kl-hub-icon";
  node.append(
    drawn(
      "svg",
      {
        "aria-hidden": "true",
        fill: "currentColor",
        height: size,
        stroke: "currentColor",
        "stroke-linejoin": "round",
        "stroke-width": 1.5,
        viewBox: "0 0 20 20",
        width: size,
      },
      drawn("path", { d: path })
    )
  );
  return node;
};

export const drawStars = (stars: number, design?: Value, size = 20) => {
  const line = () =>
    Array.from({ length: most }, () => drawingOf(design, size));
  const filled = box("k-stars-filled", ...line());
  filled.style.setProperty("width", `${(stars / most) * 100}%`);
  return box("kl-hub-rating__stars", ...line(), filled);
};

/** What other customers think of a product. */
export const buildRating = (
  { client, settings, signal: whole, store }: Hub,
  signal: AbortSignal,
  { data, id }: Product
) => {
  const { enabled, provider } = settings.section("reviews");
  if (enabled !== true) {
    return;
  }
  const service = new ReviewService(whole, client.account);
  const query = store.keyed(`rating ${id}`, async () => {
    const page = await service.readPage(id, {
      country: pageCountry(),
      limit: most,
    });
    return page.summary;
  });
  /** The merchant chooses the form of the stars with the widgets of the store. */
  const design = store.keyed("stars", async () => {
    // oxlint-disable-next-line unicorn/no-useless-undefined -- No product is asked for.
    const { widgets } = await service.readSettings(undefined);
    const stars = listOf(widgets)
      .map(fieldsOf)
      .find((widget) => widget.widget_type === "STARS");
    return parseFields(textOf(stars?.json_data) ?? "")?.star_shape;
  });
  return live(signal, [query], () => {
    const kept = parseFields(
      readStorage("localStorage", "__kla_viewed_reviewed_items")
    );
    const notes = fieldsOf(kept?.[id]);
    const summary = fieldsOf(query.data);
    const own = fieldsOf(data.reviews);
    let { count, stars } = rate(own.ratingCount, own.rating);
    if (provider === "KLAVIYO") {
      ({ count, stars } = rate(summary.review_count, summary.star_rating));
    } else if (Object.keys(notes).length > 0) {
      ({ count, stars } = fromStore(textOf(provider), notes));
    }
    return count > 0
      ? [
          box(
            "kl-hub-rating",
            live(signal, [design], () => [drawStars(stars, design.data)]),
            element(
              "p",
              {
                class:
                  "kl-hub-text kl-hub-p kl-hub-p-normal kl-hub-rating__count k-secondary",
              },
              "(",
              String(count),
              ")"
            )
          ),
        ]
      : [];
  });
};
