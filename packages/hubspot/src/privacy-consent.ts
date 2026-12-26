import type { Fields } from "@ownside/core/values";

/** The purposes that HubSpot knows. Necessary cookies are always permitted. */
export interface ConsentChoice {
  advertisement: boolean;
  analytics: boolean;
  functionality: boolean;
}
export interface ConsentCategories extends ConsentChoice {
  necessary: boolean;
}

const none: ConsentCategories = {
  advertisement: false,
  analytics: false,
  functionality: false,
  necessary: true,
};
const purposes = new Map<string, keyof ConsentChoice>([
  ["1", "analytics"],
  ["2", "advertisement"],
  ["3", "functionality"],
]);

/** What the visitor permits. Privacy listeners receive a copy of it. */
export class HubSpotConsent {
  allowed: boolean;
  categories: ConsentCategories;
  previousCategories: ConsentCategories;

  constructor(
    allowed: boolean,
    categories?: ConsentCategories,
    previousCategories?: ConsentCategories
  ) {
    this.allowed = allowed;
    this.categories = categories
      ? { ...categories }
      : {
          advertisement: allowed,
          analytics: allowed,
          functionality: allowed,
          necessary: true,
        };
    this.previousCategories = { ...(previousCategories ?? none) };
  }

  /** Read the value of the `__hs_cookie_cat_pref` cookie. */
  static fromCookie(text: string) {
    const categories = { ...none };
    for (const part of text.split(text.includes(",") ? "," : "_")) {
      const [key = "", value, ...rest] = part.split(":");
      const purpose = purposes.get(key);
      if (purpose && value !== undefined && rest.length === 0) {
        categories[purpose] = value === "true";
      }
    }
    return HubSpotConsent.of(categories);
  }

  static of(choice: ConsentChoice | Fields) {
    const categories = {
      advertisement: Boolean(choice.advertisement),
      analytics: Boolean(choice.analytics),
      functionality: Boolean(choice.functionality),
      necessary: true,
    };
    return new HubSpotConsent(
      categories.analytics &&
        categories.advertisement &&
        categories.functionality,
      categories
    );
  }

  /** Remember the current choice as the previous one, and apply another. */
  change(choice: ConsentChoice) {
    const next = HubSpotConsent.of(choice);
    this.previousCategories = this.categories;
    this.categories = next.categories;
    this.allowed = next.allowed;
  }

  adsHasChangedToFalse() {
    return (
      this.previousCategories.advertisement && !this.categories.advertisement
    );
  }

  allCategoriesSelected() {
    return (
      this.categories.necessary && HubSpotConsent.of(this.categories).allowed
    );
  }

  getSafeCopy() {
    return new HubSpotConsent(
      this.allowed,
      this.categories,
      this.previousCategories
    );
  }

  /** Whether the visitor permits nothing beyond what is necessary. */
  isRefusal() {
    const { advertisement, analytics, functionality } = this.categories;
    return !(this.allowed || advertisement || analytics || functionality);
  }

  hasAnalyticsConsent() {
    return this.allowed || this.categories.analytics;
  }

  toCookieString() {
    return [...purposes]
      .map(([key, purpose]) => `${key}:${this.categories[purpose]}`)
      .join("_");
  }
}
