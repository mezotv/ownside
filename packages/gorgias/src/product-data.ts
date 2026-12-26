import {
  compact,
  fieldsOf,
  isPresent,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** A product that an agent or a campaign shows, in the form that pages receive. */
export interface Product extends Fields {
  id: number;
}
export interface PlanGroup {
  name: string;
  plans: { id: number; name: string; saving?: string }[];
}
export interface Choice {
  name: string;
  value: string;
}
export interface GalleryItem {
  alt: string;
  id: string;
  /** Address of the picture, or of the still of a video. */
  picture: string;
  video?: string;
}

const placeholders = /(?:attachment|shopify)[-_]placeholder\.png$/u;
const isPlaceholder = (url: string) => {
  const { hostname, pathname } = new URL(url, "https://placeholder.invalid");
  return /(?:^|\.)gorgias\.io$/u.test(hostname) && placeholders.test(pathname);
};

/** Read the products among the attachments of a message. */
export const readProducts = (attachments: Value): Product[] =>
  listOf(attachments)
    .map(fieldsOf)
    .filter(({ contentType }) => contentType === "application/productCard")
    .map((source): Product | undefined => {
      const extra = fieldsOf(source.extra);
      const id = numberOf(extra.product_id);
      const picture = textOf(source.url);
      return id
        ? {
            ...compact({
              average_rating: extra.average_rating,
              compare_at_price: extra.compare_at_price,
              currency: extra.currency,
              featured_image:
                picture && !isPlaceholder(picture) ? picture : undefined,
              position: extra.position,
              price: extra.price,
              review_count: extra.review_count,
              source: extra.source,
              title: source.name,
              tracking_url: extra.shortened_product_link,
              url: extra.product_link,
              variant_id: extra.variant_id,
            }),
            id,
          }
        : undefined;
    })
    .filter(isPresent);

export const variantsOf = (details: Fields) =>
  listOf(details.variants).map(fieldsOf);
const planCount = (details: Fields) =>
  listOf(details.selling_plan_groups)
    .map(fieldsOf)
    .reduce(
      (count, { selling_plans: plans }) => count + listOf(plans).length,
      0
    );

/** What a visitor has to decide before this product can go in the cart. */
export const traitsOf = (details?: Fields) => {
  const variants = details ? variantsOf(details) : [];
  const plans = details ? planCount(details) : 0;
  return {
    hasOptions: variants.length > 1,
    hasSubscription: details?.requires_selling_plan === true || plans > 1,
    hidesPrice:
      plans > 1 || new Set(variants.map(({ price }) => price)).size > 1,
  };
};

const pictureOf = (value: Value) =>
  textOf(value) ?? textOf(fieldsOf(value).src);
/** Shopify counts prices in hundredths. */
const amountOf = (value: Value) => {
  const amount = numberOf(value);
  return amount === undefined ? undefined : amount / 100;
};

/** Add the current price and picture of the store to a product. */
export const withDetails = (
  product: Product,
  details: Fields | undefined,
  currency: string | undefined,
  usesCheapest: boolean
): Product => {
  if (!details) {
    return product;
  }
  const variants = variantsOf(details);
  const wanted = product.variant_id;
  const named = variants.find(({ id }) => Number(id) === Number(wanted));
  if (wanted && !named) {
    return product;
  }
  const cheapest = usesCheapest
    ? variants.toSorted(
        (one, other) =>
          (numberOf(one.price) ?? 0) - (numberOf(other.price) ?? 0)
      )[0]
    : undefined;
  const chosen = named ?? cheapest;
  const source = chosen ?? details;
  const own = chosen && pictureOf(chosen.featured_image);
  const main = textOf(details.featured_image);
  return {
    ...product,
    compare_at_price: amountOf(source.compare_at_price) || undefined,
    price: amountOf(source.price),
    ...(own && { position: own === main ? details.position : null }),
    currency: textOf(details.currency) ?? currency ?? product.currency,
    featured_image: own ?? main ?? product.featured_image,
  };
};

const pathOf = (address: string) =>
  new URL(address, window.location.origin).pathname.replace(
    /\.js(?:on)?$/u,
    ""
  );
/** Whether these details belong to the page that a product links to. */
export const describes = (details: Fields | undefined, product: Product) => {
  const url = textOf(product.url);
  if (!details || !url || variantsOf(details).length === 0) {
    return false;
  }
  const own =
    textOf(details.url) ?? `/products/${textOf(details.handle) ?? ""}`;
  return details.id === product.id && pathOf(own) === pathOf(url);
};

/** Options with more than one value. The others leave nothing to choose. */
export const optionsOf = (details: Fields) =>
  listOf(details.options)
    .map(fieldsOf)
    .map((option, index) => ({
      index,
      name: textOf(option.name) ?? "",
      values: listOf(option.values).filter(isText),
    }));

const valuesOf = (variant: Fields) => listOf(variant.options).map(String);
export const choicesOf = (details: Fields, variant: Fields) =>
  valuesOf(variant).map((value, index): Choice => ({
    name: optionsOf(details)[index]?.name ?? "",
    value,
  }));

/** The variant with exactly these values, or an available one near to them. */
export const variantWith = (
  details: Fields,
  wanted: readonly string[],
  index: number
) => {
  const variants = variantsOf(details);
  const isExact = (variant: Fields) =>
    valuesOf(variant).every((value, place) => value === wanted[place]);
  const isNear = (variant: Fields) =>
    valuesOf(variant)[index] === wanted[index];
  return (
    variants.find(isExact) ??
    variants.find((variant) => isNear(variant) && variant.available === true) ??
    variants.find(isNear)
  );
};
/** Whether a value can be bought together with the other chosen values. */
export const isAvailable = (
  details: Fields,
  chosen: readonly string[],
  index: number,
  value: string
) => {
  const wanted = chosen.with(index, value);
  return variantsOf(details).some(
    (variant) =>
      variant.available === true &&
      valuesOf(variant).every((own, place) => own === wanted[place])
  );
};

const allocationsOf = (variant: Fields) =>
  listOf(variant.selling_plan_allocations).map(fieldsOf);
const savingOf = (plan: Fields) => {
  const percentage = listOf(plan.price_adjustments)
    .map(fieldsOf)
    .filter(({ value_type: type }) => type === "percentage")
    .map(({ value }) => numberOf(value) ?? 0)
    .find((value) => value > 0);
  return percentage === undefined ? undefined : `Save ${percentage}%`;
};

/** Subscriptions for one variant. A lone group that saves money has its own name. */
export const plansOf = (
  details: Fields,
  variant: Fields,
  savingName: string
): PlanGroup[] => {
  const offered = new Set(
    allocationsOf(variant).map(({ selling_plan_id: id }) => id)
  );
  const groups = listOf(details.selling_plan_groups)
    .map(fieldsOf)
    .map((group) => ({
      name: textOf(group.name) ?? "",
      plans: listOf(group.selling_plans)
        .map(fieldsOf)
        .filter(({ id }) => offered.has(id))
        .map((plan) => {
          const saving = savingOf(plan);
          return {
            id: numberOf(plan.id) ?? 0,
            name: textOf(plan.name) ?? "",
            ...(saving !== undefined && { saving }),
          };
        }),
    }))
    .filter(({ plans }) => plans.length > 0);
  const [only] = groups;
  return groups.length === 1 && only?.plans.every(({ saving }) => saving)
    ? [{ ...only, name: savingName }]
    : groups;
};

/** The price of one variant, and what it cost before. */
export const priceOf = (variant: Fields, plan: number | null) => {
  const price = amountOf(variant.price) ?? 0;
  const allocation = allocationsOf(variant).find(
    ({ selling_plan_id: id }) => id === plan
  );
  const reduced = amountOf(allocation?.price);
  if (reduced !== undefined && reduced < price) {
    return { before: price, price: reduced };
  }
  const before = amountOf(variant.compare_at_price);
  return {
    ...(before !== undefined && before > price && { before }),
    price,
  };
};

/** Among several files of a video, small mp4 files play everywhere. */
const videoOf = (media: Fields) => {
  const sources = listOf(media.sources)
    .map(fieldsOf)
    .filter(({ url }) => textOf(url)?.trim());
  const [smallest] = sources
    .filter(({ mime_type: type }) => type === "video/mp4")
    .toSorted(
      (one, other) =>
        (numberOf(one.height) ?? 0) - (numberOf(other.height) ?? 0)
    );
  return textOf((smallest ?? sources[0])?.url);
};

/** Pictures and videos of a product, in the order of the store. */
export const galleryOf = (details: Fields): GalleryItem[] =>
  listOf(details.media)
    .map(fieldsOf)
    .toSorted(
      (one, other) =>
        (numberOf(one.position) ?? 0) - (numberOf(other.position) ?? 0)
    )
    .map((media): GalleryItem | undefined => {
      const still = textOf(fieldsOf(media.preview_image).src);
      const isVideo = media.media_type === "video";
      const video = isVideo ? videoOf(media) : undefined;
      const picture = isVideo ? still : (textOf(media.src) ?? still);
      if (
        (media.media_type !== "image" && !isVideo) ||
        !(isVideo ? video : picture)
      ) {
        return undefined;
      }
      return {
        alt: textOf(media.alt) ?? "",
        id: String(media.id),
        picture: picture ?? "",
        ...(video && { video }),
      };
    })
    .filter(isPresent);

/** The name of a picture without its size and version. */
const fileOf = (url: string) => url.split(/[?#]/u)[0]?.split("/").at(-1);
/** Where the picture of a variant is in the gallery. */
export const pictureIndex = (
  gallery: readonly GalleryItem[],
  variant: Fields
) => {
  const own = pictureOf(variant.featured_image);
  return own === undefined
    ? -1
    : gallery.findIndex(
        ({ picture, video }) => !video && fileOf(picture) === fileOf(own)
      );
};
