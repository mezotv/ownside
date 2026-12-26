/** Insider's names for the products that show templates on a page. */
export const TEMPLATE_PRODUCTS = [
  "instory",
  "lead-collection",
  "purchase-trigger",
  "shopping-trigger",
  "smart-banner",
  "web-survey-questionnaire",
  "survey-questionnaire",
  "message-box",
  "web-lead-collection",
  "web-instory",
  "journey-web",
  "tab-talk",
  "web-versus",
  "mobile-versus",
];
export const RECOMMENDATION_PRODUCTS = [
  "web-smart-recommender",
  "smart-recommender",
];
export const SOCIAL_PRODUCTS = ["social-proof", "web-social-proof"];
export const EDITOR_PRODUCTS = ["custom", "mobile-experiment", "design-agent"];
export const CUSTOM_PRODUCTS = [
  "custom",
  "mobile-experiment",
  "category-optimiser",
  "design-agent",
];
export const BANNER_PRODUCTS = [
  "banner-management",
  "mobile-banner-management",
];
const templates = new Set([
  ...TEMPLATE_PRODUCTS,
  ...RECOMMENDATION_PRODUCTS,
  "eureka",
]);
export const isTemplateProduct = (product: string) => templates.has(product);
