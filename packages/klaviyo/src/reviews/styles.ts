import { listStyles } from "./list-styles.js";

const stars = `
.kl_reviews__stars_badge { align-items: center; display: inline-flex; }
.kl_reviews__stars_badge svg { display: inline-block; flex: none; }
.kl_reviews__star_rating_widget.kl_reviews__star_rating_widget {
  align-items: center; background: none; color: inherit; cursor: pointer;
  display: inline-flex; flex-wrap: wrap; padding: 0; text-decoration: none; white-space: nowrap;
}
.kl_reviews__star_rating_widget.kl_reviews__star_rating_widget .kl_reviews__stars_badge {
  gap: var(--kl-reviews-stars-star-spacing, 0); padding-right: 8px;
}
.kl_reviews__star_rating_widget.kl_reviews__star_rating_widget .kl_reviews__star--fill { stop-color: var(--kl-reviews-stars-star-color); }
.kl_reviews__star_rating_widget.kl_reviews__star_rating_widget .kl_reviews__star--empty { stop-color: var(--kl-reviews-stars-empty-star-color); }
.kl_reviews__star_rating_widget__label {
  color: var(--kl-reviews-stars-primary-font-color);
  font-family: var(--kl-reviews-stars-primary-font-font-family);
  font-size: var(--kl-reviews-stars-primary-font-font-size, 14px);
  font-weight: var(--kl-reviews-stars-primary-font-font-weight);
}
.kl_reviews__shop_badge {
  align-self: flex-start; border-radius: 5px; display: inline-block; font: 600 12px/22px system-ui, sans-serif;
  padding: 0 10px;
}
.kl_reviews__shop_badge::before { content: "✓ Shop"; }
`;

const slides = `
.klaviyo-swiper-wrapper .swiper { flex: 1; min-width: 0; overflow: hidden; }
.klaviyo-swiper-wrapper .swiper-wrapper {
  display: flex; height: 100%; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none;
}
.klaviyo-swiper-wrapper .swiper-slide { box-sizing: border-box; flex: none; scroll-snap-align: start; }
@media (prefers-reduced-motion: reduce) {
  .klaviyo-swiper-wrapper * { scroll-behavior: auto; transition: none !important; }
}
`;

const carousel = `
#klaviyo-featured-reviews-carousel, #fulfilled-featured-reviews-carousel {
  align-items: center; display: flex; flex-direction: column;
}
.kl_reviews__carousel.kl_reviews__carousel {
  background: var(--kl-reviews-featured-carousel-background-color);
  box-sizing: border-box; color: var(--kl-reviews-featured-primary-font-color);
  margin: var(--kl-reviews-featured-widget-margin-top) var(--kl-reviews-featured-widget-margin-right)
    var(--kl-reviews-featured-widget-margin-bottom) var(--kl-reviews-featured-widget-margin-left);
  border-radius: 8px; max-width: 1100px; padding: 36px 0; position: relative; width: 100%;
}
.kl_reviews__carousel .kl_reviews__stars_badge { display: block; white-space: nowrap; }
.kl_reviews__carousel .kl_reviews__stars_badge svg + svg { margin-left: var(--kl-reviews-featured-star-spacing, 0); }
.kl_reviews__carousel .kl_reviews__star--fill { stop-color: var(--kl-reviews-featured-star-color); }
.kl_reviews__carousel .kl_reviews__star--empty { stop-color: var(--kl-reviews-featured-empty-star-color); }
.kl_reviews__carousel__header {
  color: var(--kl-reviews-featured-headline-font-color); display: flex;
  font-family: var(--kl-reviews-featured-headline-primary-font-font-family);
  font-size: var(--kl-reviews-featured-headline-primary-font-font-size);
  font-weight: var(--kl-reviews-featured-headline-primary-font-font-weight);
  justify-content: var(--kl-reviews-featured-featured-carousel-headline-alignment);
  margin: 0 0 var(--kl-reviews-featured-featured-carousel-headline-gap);
}
.kl_reviews__carousel .swiper-wrapper { gap: 10px; }
.kl_reviews__carousel .swiper-slide {
  --kl-count: 1; padding: 12px 0; transition: transform 0.5s ease;
  width: calc((100% - 10px * (var(--kl-count) - 1)) / var(--kl-count));
}
@media (min-width: 600px) { .kl_reviews__carousel .swiper-slide { --kl-count: var(--kl-slides, 1); } }
@media (min-width: 900px) { .kl_reviews__carousel .swiper-slide { --kl-count: var(--kl-slides-wide, 1); } }
@media (min-width: 700px) { .kl_reviews__carousel .swiper-slide:hover { transform: translateY(-8px); } }
[class^="kl_reviews__carousel__slide"] {
  border-radius: var(--kl-reviews-featured-corner-radius, 8px); box-sizing: border-box;
  height: calc(100% - 2px); margin: 0 2px; overflow: hidden;
}
[class^="kl_reviews__carousel__slide--shadow"] { box-shadow: 0 3px 8px rgb(55 63 71 / 16%); margin: 0 8px; }
[class^="kl_reviews__carousel__slide"][class$="--border"] {
  border: var(--kl-reviews-featured-card-border-width) solid var(--kl-reviews-featured-card-border-color);
}
.kl_reviews__carousel a.kl_reviews__carousel__link {
  color: var(--kl-reviews-featured-primary-font-color); display: flex; flex-direction: column;
  height: 100%; text-decoration: none;
}
.kl_reviews__carousel__image_wrapper { display: grid; overflow: hidden; }
.kl_reviews__carousel__image_wrapper > * {
  grid-area: 1 / 1; height: var(--kl-reviews-featured-featured-image-size, 180px); width: 100%;
}
.kl_reviews__carousel__image_background { background-position: center; background-size: cover; filter: blur(20px); }
img.kl_reviews__carousel__image { object-fit: var(--kl-reviews-featured-featured-image-fit); position: relative; }
.kl_reviews__carousel__review {
  background: var(--kl-reviews-featured-card-color); display: flex; flex: 1; flex-direction: column;
  font-size: 16px; padding: 16px 20px 18px;
}
.kl_reviews__carousel__meta, .kl_reviews__carousel__author {
  align-items: center; color: var(--kl-reviews-featured-secondary-font-color); display: flex; flex-wrap: wrap;
  font-family: var(--kl-reviews-featured-secondary-font-font-family);
  font-size: var(--kl-reviews-featured-secondary-font-font-size, inherit);
  font-weight: var(--kl-reviews-featured-secondary-font-font-weight);
}
.kl_reviews__carousel__meta { justify-content: space-between; margin-bottom: 12px; }
.kl_reviews__carousel__author, .kl_reviews__carousel__time_badge { gap: 8px; }
.kl_reviews__carousel__time_badge { align-items: center; display: flex; }
.kl_reviews__carousel__author svg { color: #1c65ad; }
.kl_reviews__carousel__time_badge svg, .kl_reviews__carousel__author svg { flex: none; }
.kl_reviews__carousel__content {
  align-items: var(--kl-reviews-featured-content-alignment); display: flex; flex-direction: column; gap: 8px;
  height: 100%; justify-content: space-between; line-height: 1.5;
  text-align: var(--kl-reviews-featured-text-alignment);
}
.kl_reviews__carousel__content__header { width: 100%; }
.kl_reviews__carousel__content_title, .kl_reviews__carousel__content_body {
  -webkit-box-orient: vertical; display: -webkit-box; overflow: hidden; overflow-wrap: anywhere;
}
.kl_reviews__carousel__content_title {
  -webkit-line-clamp: 1; color: var(--kl-reviews-featured-review-title-font-color);
  font-family: var(--kl-reviews-featured-review-title-font-font-family);
  font-size: var(--kl-reviews-featured-review-title-font-font-size, 16px);
  font-weight: var(--kl-reviews-featured-review-title-font-font-weight); margin-bottom: 8px;
}
.kl_reviews__carousel__content_body {
  -webkit-line-clamp: var(--kl-reviews-featured-featured-text-limit, none);
  color: var(--kl-reviews-featured-primary-font-color);
  font-family: var(--kl-reviews-featured-primary-font-font-family);
  font-size: var(--kl-reviews-featured-primary-font-font-size, 16px);
  font-weight: var(--kl-reviews-featured-primary-font-font-weight); margin-bottom: 12px;
}
.kl_reviews__carousel__shop_syndication_badge { margin-top: 12px; min-height: 30px; }
.kl_reviews__carousel button.kl_reviews__carousel__prev_button,
.kl_reviews__carousel button.kl_reviews__carousel__next_button,
.kl_reviews__lightbox__image_list button {
  align-items: center; appearance: none; background: #fff; border: 0; border-radius: 50%;
  box-shadow: 0 1px 6px rgb(55 63 71 / 25%); color: #373f47; cursor: pointer; display: flex; flex: none;
  height: 32px; justify-content: center; padding: 0; width: 32px;
}
.kl_reviews__carousel > button { position: absolute; top: 45%; transition: opacity 0.2s, transform 0.5s; z-index: 2; }
.kl_reviews__carousel > .kl_reviews__carousel__prev_button { left: -8px; }
.kl_reviews__carousel > .kl_reviews__carousel__next_button { right: -8px; }
.klaviyo-swiper-wrapper button.swiper-button-disabled { opacity: 0; }
`;

const dialogs = `
body.kl_reviews__modal_open { overflow: hidden; }
.kl_reviews__lightbox_background, .kl_reviews__submission_modal__overlay {
  align-items: center; display: flex; inset: 0; justify-content: center; position: fixed;
}
.kl_reviews__lightbox_background {
  background: rgb(0 0 0 / 50%); box-sizing: border-box; flex-direction: column; gap: 12px; outline: none;
  padding: 16px 0 12px; z-index: 9000;
}
.kl_reviews__lightbox__content_wrapper {
  background: #fff; border-radius: 24px; display: flex; flex: 1; max-height: 852px; max-width: 1000px; min-height: 0;
  overflow: hidden; position: relative; width: 100%;
}
.kl_reviews__lightbox__container { display: flex; flex: 1; flex-direction: column; min-width: 0; overflow: auto; }
button.kl_reviews__close_button, button.kl_reviews__submission_modal__loading_close {
  align-items: center; background: rgb(40 40 40 / 60%); border: 0; border-radius: 50%; color: #fff; cursor: pointer;
  display: flex; height: 40px; justify-content: center; padding: 0; position: absolute; right: 8px; top: 8px;
  width: 40px; z-index: 3;
}
.kl_reviews__lightbox__left .swiper { height: 100%; }
.kl_reviews__lightbox__left .swiper-slide {
  align-items: center; display: flex; justify-content: center; width: 100%;
}
.kl_reviews__lightbox__left img, .kl_reviews__lightbox__left video {
  height: 100%; max-height: calc(100vh - 236px); object-fit: contain; width: 100%;
}
.kl_reviews__gallery_lightbox_thumbnail_container, .kl_reviews__gallery_lightbox_video_container {
  height: 100%; width: 100%;
}
.kl_reviews__lightbox__right {
  color: var(--kl-reviews-reviews-primary-font-color);
  font-family: var(--kl-reviews-reviews-primary-font-font-family);
  font-size: var(--kl-reviews-reviews-primary-font-font-size, 14px);
  font-weight: var(--kl-reviews-reviews-primary-font-font-weight); padding: 24px;
}
.kl_reviews__lightbox__right__header, .kl_reviews__lightbox__right__meta, .kl_reviews__lightbox__time_badge {
  align-items: center; display: flex; flex-wrap: wrap; font-size: 12px; gap: 6px;
}
.kl_reviews__lightbox__right__header { justify-content: space-between; margin-bottom: 16px; }
.kl_reviews__lightbox__right__meta { margin-bottom: 16px; }
.kl_reviews__lightbox__image_list { align-items: center; display: flex; gap: 8px; max-width: 100%; padding: 0 12px; }
.kl_reviews__lightbox__image_list .swiper { max-width: 472px; }
.kl_reviews__lightbox__image_list .swiper-wrapper { gap: 12px; }
.kl_reviews__lightbox__image_list .swiper-slide { cursor: pointer; height: 40px; position: relative; width: 40px; }
.kl_reviews__lightbox__image_list img {
  border: 1px solid transparent; border-radius: 8px; box-sizing: border-box; height: 40px; object-fit: cover;
  width: 40px;
}
.kl_reviews__lightbox__image_list .swiper-slide-thumb-active img { border-color: #fff; }
.kl_reviews__gallery_lightbox_thumbnail_video_indicator {
  color: #fff; display: grid; inset: 0; place-items: center; pointer-events: none; position: absolute;
}
@media (min-width: 700px) {
  .kl_reviews__lightbox_background { padding: 32px; }
  .kl_reviews__lightbox__container { display: grid; grid-template-columns: minmax(0, 1fr) 360px; overflow: hidden; }
  .kl_reviews__lightbox__left { min-height: 0; }
  .kl_reviews__lightbox__left img, .kl_reviews__lightbox__left video { max-height: min(852px, 100vh - 112px); }
  .kl_reviews__lightbox__right { overflow: auto; padding-top: 56px; }
}
.kl_reviews__submission_modal__overlay { outline: none; z-index: 1000000; }
.kl_reviews__submission_modal__loading { height: 280px; max-width: 535px; position: relative; width: 90vw; }
.kl_reviews__submission_modal__frame { border: 0; border-radius: 10px; max-width: 575px; width: 90vw; }
@media (max-width: 600px) { .kl_reviews__submission_modal__frame { max-height: 95vh; width: 98vw; } }
`;

export const createBaseSheet = () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync([stars, listStyles, slides, carousel, dialogs].join("\n"));
  return sheet;
};

/** Write the settings of the account. Styles of the shop can replace them. */
export const setVariables = (
  sheet: CSSStyleSheet,
  variables: readonly (readonly [string, string])[]
) => {
  sheet.replaceSync("@layer base { :root {} }");
  const [layer] = sheet.cssRules;
  const [rule] = layer instanceof CSSLayerBlockRule ? layer.cssRules : [];
  if (rule instanceof CSSStyleRule) {
    for (const [name, value] of variables) {
      rule.style.setProperty(name, value);
    }
  }
};
