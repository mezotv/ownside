import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

type Id = number | string;
export interface Picture {
  alt: string;
  path: string;
}
export interface Price {
  amount: number | string;
  currency: string;
}
export interface Variant {
  available: boolean;
  compareAt?: Price;
  id: string;
  image?: string;
  price?: Price;
  title: string;
}
export interface Product {
  handle: string;
  id: string;
  image?: string;
  link?: string;
  price: Price;
  selectedVariant?: string;
  sticker?: Fields;
  title: string;
  variants: Variant[];
}
interface Teaser {
  image: Picture;
  message: string;
}
interface Basic {
  teaser: Teaser;
  title?: string;
}
export interface CtaContent extends Basic {
  button: { closes: boolean; link: string; target: string; text: string };
  image: Picture;
  kind: "cta";
  message: string;
}
export interface EmailContent extends Basic {
  buttonText: string;
  image: Picture;
  kind: "email";
  label: string;
  message: string;
  thanks: string;
}
export interface OneClickContent {
  button?: string;
  kind: "one_click";
  link: string;
  target: string;
  teaser: Teaser;
}
export interface PushContent {
  allow?: string;
  /** Days until the prompt may return. */
  askAgain: number | null;
  deny?: string;
  kind: "push_prompt";
  message?: string;
}
export interface ProductsContent {
  addToCart: {
    button?: string;
    checkout?: string;
    enabled: boolean;
    proceed?: string;
    title?: string;
  };
  kind: "ai_recommendations";
  subtitle: string;
  title: string;
}
export type NotificationContent =
  | CtaContent
  | EmailContent
  | OneClickContent
  | ProductsContent
  | PushContent;
export interface FeedNotification {
  campaignId: Id;
  clicked: boolean;
  completed: boolean;
  content: NotificationContent;
  coupons?: { code?: string; id: string }[];
  isControlGroup: boolean;
  name: string;
  oldestVariantId: Id | null;
  products: Product[];
  seen: boolean;
  variantId: Id | null;
}

const idIn = (value: Value) =>
  isText(value) || isNumber(value) ? value : null;
const texts = <Name extends string>(
  source: Fields,
  names: Record<Name, string>
) =>
  // SAFETY: The result only has names from the given record, and only with texts.
  Object.fromEntries(
    Object.entries<string>(names).flatMap(([name, key]) => {
      const text = textOf(source[key]);
      return text ? [[name, text]] : [];
    })
  ) as Partial<Record<Name, string>>;
const pictureIn = (value: Value): Picture => {
  const { alt, path } = fieldsOf(value);
  return { alt: textOf(alt) ?? "", path: textOf(path) ?? "" };
};
const teaserIn = (value: Value): Teaser => {
  const { image, message } = fieldsOf(value);
  return { image: pictureIn(image), message: textOf(message) ?? "" };
};
const ctaIn = (content: Fields): NotificationContent => {
  const main = fieldsOf(content.message);
  return {
    button: {
      closes: main.button_type === "close",
      link: main.button_type === "link" ? (textOf(main.button_link) ?? "") : "",
      target: textOf(main.button_link_target) ?? "",
      text: textOf(main.button_text) ?? "",
    },
    image: pictureIn(main.image),
    kind: "cta",
    message: textOf(main.message) ?? "",
    teaser: teaserIn(content.teaser),
    ...texts(content, { title: "title" }),
  };
};
const emailIn = (content: Fields): NotificationContent => {
  const main = fieldsOf(content.message);
  return {
    buttonText: textOf(main.button_text) ?? "",
    image: pictureIn(main.image),
    kind: "email",
    label: textOf(main.label) ?? "",
    message: textOf(main.message) ?? "",
    teaser: teaserIn(content.teaser),
    thanks: textOf(fieldsOf(content.thank_you).message) ?? "",
    ...texts(content, { title: "title" }),
  };
};
const contentIn = (value: Value): NotificationContent | undefined => {
  const content = fieldsOf(value);
  const { kind } = content;
  const teaser = teaserIn(content.teaser);
  switch (kind) {
    case "cta": {
      return ctaIn(content);
    }
    case "email": {
      return emailIn(content);
    }
    case "one_click": {
      const {
        has_button: hasButton,
        link,
        link_target: target,
      } = fieldsOf(content.teaser);
      return {
        kind,
        link: textOf(link) ?? "",
        target: textOf(target) ?? "",
        teaser,
        ...(hasButton
          ? texts(fieldsOf(content.teaser), { button: "button_label" })
          : undefined),
      };
    }
    case "push_prompt": {
      return {
        askAgain: numberOf(content.ask_again_days) ?? null,
        kind,
        ...texts(content, {
          allow: "allow_label",
          deny: "deny_label",
          message: "message",
        }),
      };
    }
    case "ai_recommendations": {
      const cart = fieldsOf(content.add_to_cart);
      return {
        addToCart: {
          enabled: cart.enabled === true,
          ...texts(cart, {
            button: "button_label",
            checkout: "checkout_label",
            proceed: "continue_label",
            title: "title",
          }),
        },
        kind,
        subtitle: textOf(content.subtitle) ?? "",
        title: textOf(content.title) ?? "",
      };
    }
    default:
    // A kind that this version does not know. The caller skips it.
  }
};
const priceIn = (value: Value): Price | undefined => {
  const { amount, currencyCode } = fieldsOf(value);
  return isText(amount) || isNumber(amount)
    ? { amount, currency: textOf(currencyCode) ?? "USD" }
    : undefined;
};
const variantIn = (value: Value): Variant => {
  const fields = fieldsOf(value);
  const image = textOf(fieldsOf(fields.image).url);
  const price = priceIn(fields.price);
  const compareAt = priceIn(fields.compareAtPrice);
  return {
    available: fields.availableForSale === true,
    id: String(fields.id),
    title: textOf(fields.title) ?? "",
    ...(image && { image }),
    ...(price && { price }),
    ...(compareAt && { compareAt }),
  };
};
const productIn = (value: Value): Product => {
  const fields = fieldsOf(value);
  const image = textOf(fieldsOf(fields.featuredImage).url);
  const link = textOf(fields.onlineStoreUrl);
  const selected =
    idIn(fieldsOf(fields.displayParameters).selectedVariantId) ??
    idIn(fields.variantId);
  return {
    handle: String(fields.handle),
    id: String(fields.id),
    price: priceIn(fieldsOf(fields.priceRange).minVariantPrice) ?? {
      amount: "",
      currency: "USD",
    },
    title: textOf(fields.title) ?? "",
    variants: listOf(fieldsOf(fields.variants).nodes).map(variantIn),
    ...(image && { image }),
    ...(link && { link }),
    ...(selected ? { selectedVariant: String(selected) } : undefined),
    ...(isFields(fields.stickers) && { sticker: fields.stickers }),
  };
};
const isTrue = (value: Value) => isFlag(value) && value;

/** Check a notification that the service sent. */
export const notificationIn = (value: Value): FeedNotification[] => {
  const fields = fieldsOf(value);
  const campaign = fieldsOf(fields.campaign);
  const context = fieldsOf(fields.context);
  const campaignId = idIn(campaign.campaignId);
  const content = contentIn(fieldsOf(campaign.definition).content);
  if (campaignId === null || !content) {
    return [];
  }
  const coupons = Array.isArray(context.coupons)
    ? context.coupons.map((entry) => {
        const coupon = fieldsOf(entry);
        return {
          id: String(coupon.couponId),
          ...texts(coupon, { code: "code" }),
        };
      })
    : undefined;
  return [
    {
      campaignId,
      clicked: isTrue(fields.clicked),
      completed: isTrue(fields.completed),
      content,
      isControlGroup: isTrue(fields.isControlGroup),
      name: textOf(campaign.name) ?? "",
      oldestVariantId: idIn(campaign.oldestVariantId),
      products: listOf(context.products).map(productIn),
      seen: isTrue(fields.seen),
      variantId: idIn(campaign.variantId),
      ...(coupons && { coupons }),
    },
  ];
};
/** Shopify IDs can be addresses that end with the number. */
export const shortId = (id: string) => id.split("/").at(-1) ?? id;
/** The variant that a product card shows. */
export const shownVariant = ({ selectedVariant, variants }: Product) =>
  variants.find(({ id }) => shortId(id) === selectedVariant) ??
  variants.find(({ available }) => available) ??
  variants[0];
