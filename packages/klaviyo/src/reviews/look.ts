import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { ageOf, fill, plainNumber } from "./format.js";

/** The three kinds of blocks that show reviews. */
export type Kind = "featured" | "reviews" | "stars";

const plainFont = { font_family: "inherit", font_weight: 400 };
const ink = "#202223";
const quiet = "#606A72";
/** Klaviyo's name for the form of a star. */
const designSetting = "star_shape";

/** What Klaviyo uses for a setting that the account left out. */
const defaults: Fields = {
  accent_color: "#1C65AD",
  button_corner_radius: 8,
  button_font: plainFont,
  button_font_color: "white",
  button_hover_color: quiet,
  button_inner_padding: { bottom: 8, left: 8, right: 8, top: 8 },
  card_border_color: "unset",
  card_border_width: 1,
  card_color: "white",
  card_shadow: true,
  carousel_background_color: "unset",
  corner_radius: 8,
  display_carousel_image: "true",
  empty_star_color: "#E5E5E5",
  featured_carousel_headline_alignment: "2",
  featured_carousel_headline_gap: 12,
  featured_image_fit: "cover",
  featured_image_size: "large",
  featured_reviews_per_page: 3,
  featured_text_limit: 3,
  filter_background_color: "rgba(32, 34, 35, 0.1)",
  filter_button_border_width: 1,
  filter_button_letter_spacing: 0,
  filter_corner_radius: 24,
  filter_placeholder_text_color: quiet,
  filter_show_search_icon: true,
  has_questions_enabled: true,
  headline_font_color: ink,
  headline_primary_font: {
    font_family: "inherit",
    font_size: "28px",
    font_weight: 600,
  },
  primary_background_color: "unset",
  primary_font: plainFont,
  primary_font_color: ink,
  review_author: true,
  review_body: true,
  review_custom_questions: true,
  review_images_corner_radius: 0,
  review_images_size: "medium",
  review_incentivized: true,
  review_media: true,
  review_stars: true,
  review_store_reply: true,
  review_timestamp: true,
  review_title: true,
  review_title_font: { font_family: "inherit", font_weight: 600 },
  review_title_font_color: ink,
  review_verified: true,
  secondary_font: plainFont,
  secondary_font_color: quiet,
  show_custom_questions_filters: true,
  show_featured_carousel_date: true,
  show_featured_carousel_username: true,
  show_featured_carousel_verified_badge: true,
  show_media_filter: true,
  show_rating_filter: true,
  show_search_bar: true,
  show_sorting: true,
  show_store_reviews: true,
  show_write_review_button: true,
  star_color: "#F8BE00",
  star_design: "star_standard",
  star_spacing: 0,
  summary_average_stars: true,
  summary_custom_questions: true,
  summary_histogram: true,
  summary_images_corner_radius: 0,
  text_alignment: "1",
  widget_margin: { bottom: 0, left: 0, right: 0, top: 0 },
};

const everywhere = [
  "widget_margin",
  "star_color",
  "empty_star_color",
  "star_spacing",
  "primary_font",
  "primary_font_color",
];
const boxes = [
  ...everywhere,
  "corner_radius",
  "secondary_font",
  "secondary_font_color",
];
/** The settings that a shop can read as variables, per kind of block. */
const variables = {
  featured: [
    ...boxes,
    "card_border_color",
    "card_border_width",
    "card_color",
    "carousel_background_color",
    "content_alignment",
    "featured_carousel_headline_alignment",
    "featured_carousel_headline_gap",
    "featured_image_fit",
    "featured_image_size",
    "featured_text_limit",
    "headline_font_color",
    "headline_primary_font",
    "review_title_font",
    "review_title_font_color",
    "text_alignment",
  ],
  reviews: [
    ...boxes,
    "accent_color",
    "button_border",
    "button_color",
    "button_corner_radius",
    "button_font",
    "button_font_color",
    "button_hover_color",
    "button_inner_padding",
    "division_lines",
    "filter_background_color",
    "filter_button_background_color",
    "filter_button_border_color",
    "filter_button_border_width",
    "filter_button_corner_radius",
    "filter_button_font",
    "filter_button_font_color",
    "filter_button_letter_spacing",
    "filter_corner_radius",
    "filter_placeholder_text_color",
    "primary_background_color",
    "review_images_corner_radius",
    "review_images_size",
    "secondary_background_color",
    "summary_images_corner_radius",
  ],
  stars: everywhere,
} satisfies Record<Kind, string[]>;

/** Values that the account stores as a word or a number. */
const words = new Map<string, ReadonlyMap<Value, string>>([
  [
    "content_alignment",
    new Map([
      ["1", "baseline"],
      ["2", "center"],
      ["3", "end"],
    ]),
  ],
  [
    "featured_carousel_headline_alignment",
    new Map([
      ["1", "left"],
      ["2", "center"],
      ["3", "right"],
    ]),
  ],
  [
    "featured_image_size",
    new Map([
      ["large", "300px"],
      ["medium", "240px"],
      ["small", "180px"],
    ]),
  ],
  [
    "review_images_size",
    new Map([
      ["large", "160px"],
      ["medium", "120px"],
      ["small", "80px"],
    ]),
  ],
  [
    "text_alignment",
    new Map([
      ["1", "left"],
      ["2", "center"],
      ["3", "right"],
    ]),
  ],
]);
const lengths =
  /(?:_gap|_radius|_spacing|(?:card|filter_button)_border_width|_(?:margin|padding)_(?:bottom|left|right|top)|_images?_size)$/u;
const plain =
  /(?:_color|_font_(?:family|size|weight)|_image_fit|_text_limit|(?:button_border|division_lines)_style)$/u;

const cssValue = (name: string, value: Value) => {
  if (isNumber(value) && lengths.test(name)) {
    return `${value}px`;
  }
  const word = words.get(name)?.get(value);
  if (word) {
    return word;
  }
  return plain.test(name) && (isNumber(value) || isText(value))
    ? String(value)
    : undefined;
};

/** One entry per variable. A nested setting becomes several of them. */
const flatten = (name: string, value: Value): [string, Value][] =>
  isFields(value)
    ? Object.entries(value).map(([part, item]) => [`${name}_${part}`, item])
    : [[name, value]];

/** How one kind of block looks, and its texts. */
export class Look {
  readonly kind: Kind;
  readonly locale: string | undefined;
  readonly shop: Fields;
  readonly texts: Fields;
  /** Settings of the whole account, which all blocks share. */
  readonly account: Fields;
  /** The settings that the account chose itself. */
  private readonly given: Fields;
  private readonly values: Fields;

  constructor(kind: Kind, account: Fields, shop: Fields = {}) {
    this.kind = kind;
    this.account = account;
    this.shop = shop;
    this.texts = fieldsOf(account.i18n);
    this.locale = textOf(account.locale);
    const entry = listOf(account.widgets)
      .map(fieldsOf)
      .find(({ widget_type: type }) => type === kind.toUpperCase());
    const stored = parseFields(textOf(entry?.json_data)) ?? {};
    this.given = Object.fromEntries(
      Object.entries({ ...stored, star_design: stored[designSetting] }).filter(
        ([, value]) => value !== null && value !== undefined
      )
    );
    const merged: Fields = {
      ...defaults,
      featured_carousel_headline: this.texts.customerReviews,
      ...this.given,
    };
    // Klaviyo reads both alignments from one setting.
    this.values = { ...merged, content_alignment: merged.text_alignment };
  }

  read(name: string) {
    return this.values[name];
  }

  isGiven(name: string) {
    return Boolean(this.given[name]);
  }

  has(name: string) {
    return Boolean(this.values[name]);
  }

  /** A text of the account with its placeholders filled in. */
  say(name: string, values: Fields = {}, fallback = "") {
    return fill(textOf(this.texts[name]) ?? fallback, values);
  }

  count(count: Value) {
    return this.say(
      count === 1 ? "numberOfReviewsSingular" : "numberOfReviews",
      { count: String(count ?? 0) }
    );
  }

  number(value: number) {
    return plainNumber(value, this.locale);
  }

  age(time: Value) {
    return ageOf(time, this.locale);
  }

  /** Whether the store has reviews of its own next to those of its products. */
  get storeTab() {
    return (
      this.has("show_store_reviews") && this.has("display_store_reviews_tab")
    );
  }

  get playsVideo() {
    return Boolean(fieldsOf(this.shop.feature_flags).enable_video_access);
  }

  /** The variables that the style sheet reads. The browser checks the values. */
  variables(): [string, string][] {
    const isSquare = this.values.button_corner_radius === 0;
    const own = variables[this.kind].flatMap((name) =>
      flatten(name, this.values[name]).flatMap(
        ([key, value]): [string, string][] => {
          const text = cssValue(key, value);
          return text === undefined
            ? []
            : [[`--kl-reviews-${this.kind}-${key.replaceAll("_", "-")}`, text]];
        }
      )
    );
    return [
      [
        "--kl-reviews-reviews-filter-button-corner-radius-fallback",
        isSquare ? "0px" : "24px",
      ],
      ...own,
    ];
  }
}
