import { badgeColor } from "./feed-badge.js";
import { mobileWidth } from "./page.js";
import type { FeedSettings } from "./site.js";

const embedId = "wisepops-feed-embed";

/** Styles for the bells, which are part of the page itself. */
const pageStyles = (count: string) => `
:root { --wisepops-feed-count-background: ${count}; }
.wisp { position: relative; cursor: pointer; }
.wisp_extra_count { position: relative; }
.wisepops-positioner { box-sizing: border-box; display: inline-flex; margin: auto; vertical-align: middle; }
:is(.wisepops-bell, .wisepops-floating-bell),
:is(.wisepops-bell, .wisepops-floating-bell):empty {
  display: block; width: 24px; height: 24px;
  -webkit-mask-size: 24px 24px; mask-size: 24px 24px;
}
:is(.wisepops-device-desktop, .wisepops-device-mobile) { display: inline-flex; }
@media (max-width: ${mobileWidth}px) { .wisepops-device-desktop { display: none; } }
@media not all and (max-width: ${mobileWidth}px) { .wisepops-device-mobile { display: none; } }
.wisp_floating {
  position: fixed; z-index: 9999997;
  display: flex; align-items: center; justify-content: center;
  width: 56px; height: 56px; border-radius: 100%;
  box-shadow: 0 4px 4px rgb(0 0 0 / 25%);
}
.wisp_floating:focus-visible { outline: 2px solid #fff; box-shadow: 0 0 0 4px #46453d; }
.wisp_floating :is(.wisp_icon, .wisp_close) { display: flex; transition: opacity 300ms; }
.wisp_floating .wisp_icon_image img { width: 32px; height: 32px; object-fit: cover; }
.wisp_floating .wisp_close { position: absolute; inset: 21px auto auto 21px; opacity: 0; transform: rotate(0); transition: opacity 300ms, transform 300ms; }
.wisp--open .wisp_icon { opacity: 0; }
.wisp--open .wisp_close { opacity: 1; transform: rotate(90deg); }
.wisp_count {
  position: absolute; width: 15px; height: 15px; border-radius: 100%;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
  font-size: 10px; font-weight: 700; line-height: 15px;
  letter-spacing: normal; text-align: center; cursor: pointer; user-select: none;
}
.wisp_floating .wisp_count { width: 19px; height: 19px; line-height: 19px; }
.wisp_screen_reader_only {
  position: absolute !important; width: 0; height: 0;
  overflow: hidden; opacity: 0; pointer-events: none;
}
@keyframes wisepops-spring {
  from { opacity: 1; transform: scale(0); }
  30% { transform: scale(1.25); }
  55% { transform: scale(0.9); }
  80% { transform: scale(1.05); }
  to { opacity: 1; transform: none; }
}
.attention_alert::before {
  content: ""; position: absolute; inset: 0; border-radius: 50%;
  background: var(--wisepops-feed-count-background);
  animation: wisepops-spring 1.5s linear forwards;
}
.attention_alert { background: none !important; }
.attention_alert * { position: absolute; inset: 0; opacity: 0; animation: wisepops-spring 1.5s linear 100ms both; }
@media (prefers-reduced-motion: reduce) {
  .attention_alert::before, .attention_alert * { animation-duration: 1ms; }
}`;

/** Add the styles of the bells to the page. */
export const addPageStyles = (settings: FeedSettings, nonce?: string) => {
  const current = document.querySelector(`#${embedId}`);
  if (current) {
    return () => {
      // The styles belong to someone else.
    };
  }
  const style = document.createElement("style");
  style.id = embedId;
  if (nonce) {
    style.nonce = nonce;
  }
  style.textContent = pageStyles(
    settings.widget_count_background ?? badgeColor
  );
  document.head.append(style);
  return () => style.remove();
};

const fontOf = ({ font, google_font: google }: FeedSettings) =>
  google ?? font ?? "Inter";
/** Load the font that the account chose from Google Fonts. */
export const addFont = (settings: FeedSettings) => {
  const font = fontOf(settings);
  const id = `wisepops-feed-font-${font.replaceAll(/\s+/gu, "-")}`;
  if (font === "none" || document.querySelector(`#${CSS.escape(id)}`)) {
    return () => {
      // Nothing was added.
    };
  }
  const link = document.createElement("link");
  link.id = id;
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css?family=${encodeURIComponent(font)}:400,500,600,700&display=swap`;
  document.head.append(link);
  return () => link.remove();
};

const variables = (settings: FeedSettings) => `
:host {
  --wp-color-text: ${settings.text_color ?? "#000000"};
  --wp-color-arrow: ${settings.arrow_color ?? "#007AFF"};
  --wp-color-dot: ${settings.dot_color ?? "#007AFF"};
  --wp-color-button-bg: ${settings.button_color ?? settings.second_step_button_color ?? "#000000"};
  --wp-color-button-text: ${settings.button_text_color ?? settings.second_step_button_text_color ?? "#ffffff"};
  --wp-color-button-border: ${settings.button_border_color ?? "transparent"};
  --wp-border-radius-button: ${settings.button_border_radius ?? "8"}px;
  --wp-font-family: ${fontOf(settings)};
}`;

/** Pixels that the CSS of an account can change, by the name of their variable. */
const sizes = {
  "border-radius": 8,
  "panel-max-height": 500,
  "panel-width": 400,
  "product-image-size": 148,
  "teaser-image-size": 64,
};
const sizeVariables = Object.entries(sizes)
  .map(([name, pixels]) => `--wp-${name}: ${pixels}px;`)
  .join(" ");
const panel = `
:host { all: initial; font-family: var(--wp-font-family); --wp-color-background: #fff; ${sizeVariables} }
*, ::before, ::after { box-sizing: border-box; }
h3, h4, p, ul { margin: 0; padding: 0; }
strong { font-weight: 600; }
button { font-family: inherit; }
:focus-visible { outline: 2px solid #46453d; outline-offset: 2px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.rich-text :is(p, ul, ol) { margin: 0; }
.rich-text img { max-width: 100%; }
.coupon { padding: 0 6px; border: 1px solid #30b661; border-radius: 2px; background: #e8f7ed; color: #157f3c; font-weight: 500; }
.feed-panel {
  position: fixed; z-index: 2147483647;
  display: flex; flex-direction: column;
  width: var(--wp-panel-width); max-height: var(--wp-panel-max-height); overflow: hidden;
  border-radius: var(--wp-border-radius); outline: none;
  background: var(--wp-color-background); color: #000;
  box-shadow: 0 8px 16px rgb(0 0 0 / 8%); will-change: transform;
  transform: translateY(0);
  transition: opacity 300ms, transform 300ms, visibility 300ms;
}
.feed-panel:not(.feed-panel--open) { opacity: 0; visibility: hidden; transform: translateY(var(--away, 12px)); }
:is(.feed-panel--top-left, .feed-panel--top-right) { --away: -12px; }
.feed-panel--animating-height { max-height: none; transition: opacity 300ms, transform 300ms, visibility 300ms, height 300ms; }
.feed-panel__content { position: relative; display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; }
.feed-panel--measuring { position: absolute; width: 100%; visibility: hidden; }
.custom-scrollbar { position: absolute; inset: 0 0 0 auto; z-index: 1; width: 11px; pointer-events: none; }
.custom-scrollbar__thumb {
  position: absolute; right: 2px; width: 7px; border-radius: 7px;
  background: rgb(0 0 0 / 50%); cursor: pointer; pointer-events: auto;
  opacity: 0; transition: opacity 200ms;
}
:is(.custom-scrollbar__thumb--visible, .custom-scrollbar--dragging .custom-scrollbar__thumb) { opacity: 1; }`;

const controls = `
.button {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 8px 16px;
  border: 1px solid var(--wp-color-button-border); border-radius: var(--wp-border-radius-button);
  background: var(--wp-color-button-bg); color: var(--wp-color-button-text);
  font-size: 14px; font-weight: 600; line-height: 24px; letter-spacing: -0.18px; cursor: pointer;
  transition: background-color 200ms, color 200ms, opacity 200ms;
}
.button:hover { opacity: 0.88; }
.button:focus-visible { outline: 2px solid #fff; outline-offset: 0; box-shadow: 0 0 0 4px #46453d; }
.button--secondary { border-color: #d0d0d7; background: transparent; color: var(--wp-color-text); font-weight: 500; }
.button--disabled { cursor: not-allowed; opacity: 0.5; }
:is(.close-button, .back-button, .variant-modal__close) {
  display: flex; align-items: center; justify-content: center; padding: 0;
  border: 0; background: transparent; color: #73737c; cursor: pointer;
  transition: background-color 150ms, color 150ms;
}
.close-button { flex: none; width: 24px; height: 24px; border-radius: 6px; }
.back-button { width: 40px; height: 40px; border-radius: 100%; background: var(--wp-color-background); }
:is(.close-button, .back-button):hover { background: #f5f5f5; color: #1b1b20; }
:is(.close-button, .back-button) svg { width: 24px; height: 24px; }`;

const list = `
:is(.list-view, .detail-view) {
  display: flex; flex: 1; flex-direction: column; min-height: 0;
  overflow: hidden auto; outline: none; scrollbar-width: none;
}
.detail-view { position: relative; }
:is(.list-view, .detail-view)::-webkit-scrollbar { display: none; }
:is(.list-view--enter, .list-view--leave, .detail-view--enter, .detail-view--leave) { transition: opacity 300ms, transform 300ms; }
:is(.list-view--leave, .detail-view--leave) { position: absolute; inset: 0; }
:is(.list-view--enter-from, .list-view--leave-to) { opacity: 0; transform: translateX(-30%); }
:is(.detail-view--enter-from, .detail-view--leave-to) { opacity: 0; transform: translateX(30%); }
.list-view__header {
  display: flex; align-items: center; justify-content: space-between; padding: 16px 24px;
}
.list-view__header--scrolled { box-shadow: 0 0.5px 0 rgb(51 51 51 / 24%); }
.list-view__title { font-size: 27px; font-weight: 700; line-height: 36px; letter-spacing: -0.64px; }
:is(.list-view__content, .list-view__teasers) { display: flex; flex-direction: column; }
.list-view__teasers { gap: 0; list-style: none; }
.list-view__branding {
  display: flex; flex: none; align-items: center; justify-content: center; gap: 6px; height: 32px;
  color: #73737c; font-size: 12px; line-height: 16px; text-decoration: none; transition: color 150ms;
}
.list-view__branding:hover { color: #1b1b20; }
.list-view__branding svg { flex: none; width: 16px; height: 16px; }
.list-view__branding-text { overflow-x: hidden; white-space: nowrap; }
.empty-state { display: flex; flex: 1; align-items: center; justify-content: center; min-height: 240px; padding: 24px 0; }
.empty-state__icon { width: 180px; height: 180px; }
.teaser {
  position: relative; display: flex; align-items: center; padding: 24px 24px 23px 0;
  border-bottom: 1px solid #f5f5f5; color: inherit; font-size: 16px;
  text-decoration: none; cursor: pointer; transition: background-color 150ms;
}
.teaser:hover { background: #f5f5f5; }
.teaser--read { padding-left: 24px; }
.teaser--one-click { padding-right: 44px; }
.teaser--push-prompt {
  flex-direction: column; align-items: flex-start; margin: 16px; padding: 16px;
  border: 0; border-radius: 8px; background: #f3f3f3; cursor: default;
}
.teaser--push-prompt:hover { background: #f3f3f3; }
.teaser--push-prompt .teaser__message { font-weight: 500; }
.teaser--recommendations { flex-direction: column; gap: 8px; font-weight: 500; }
.teaser__dot { flex: none; width: 8px; height: 8px; margin: 8px; border-radius: 100%; background: var(--wp-color-dot); }
.teaser__image { position: relative; inset: 0; flex: none; object-fit: cover; border-radius: 100%; block-size: var(--wp-teaser-image-size); inline-size: var(--wp-teaser-image-size); }
.teaser__content { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0; margin: 0 16px; }
.teaser__content-wrapper { display: flex; align-items: center; justify-content: space-between; width: 100%; padding-left: 24px; }
:is(.teaser__title, .teaser__message) { color: var(--wp-color-text); line-height: 24px; letter-spacing: -0.18px; }
.teaser__title { font-weight: 600; }
.teaser__arrow { display: flex; flex: none; align-items: center; justify-content: center; width: 20px; height: 20px; color: var(--wp-color-arrow); }
.teaser__arrow svg { display: block; width: 100%; height: 100%; }
.teaser__images-wrapper { position: relative; display: flex; align-items: center; width: 100%; }
.teaser__grid-images { width: 100%; display: grid; grid: auto / auto-flow calc(20% - 3.2px); gap: 4px; align-items: center; }
.teaser__grid-image { width: 100%; aspect-ratio: 1; background: #f9f9f9; object-fit: cover; }
.teaser__grid-image:first-child { border-top-left-radius: 8px; border-bottom-left-radius: 8px; }
.teaser__grid-image:last-child { border-top-right-radius: 8px; border-bottom-right-radius: 8px; }
.teaser .button { flex: none; padding: 4px 8px; }
.teaser__content .button { align-self: flex-start; margin-top: 8px; }
.teaser__buttons { display: flex; gap: 16px; margin-top: 8px; }`;

const detail = `
.detail-view__header { position: absolute; top: 16px; left: 16px; z-index: 1; }
.detail-view__content { flex: 1; }
:is(.detail, .detail__content) { display: flex; flex-direction: column; }
.detail__image-container { position: relative; padding-top: 50%; overflow: hidden; background: #f5f5f5; }
.detail__image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.detail__text-container { display: flex; flex-direction: column; padding: 24px; }
.detail__content--no-image .detail__text-container { padding-top: 72px; }
.detail__title { color: var(--wp-color-text); font-size: 21px; font-weight: 600; line-height: 24px; letter-spacing: -0.47px; }
.detail__message { margin-top: 8px; color: var(--wp-color-text); font-size: 16px; line-height: 24px; letter-spacing: -0.18px; }
.detail__subtitle { font-size: 14px; line-height: 28px; letter-spacing: -0.18px; }
.detail__action { position: relative; flex: none; padding: 0 24px 24px; }
.detail__action .button { display: block; width: 100%; }
.detail__header { display: flex; align-items: center; gap: 8px; padding: 8px; border-bottom: 1px solid #ebebec; }
.detail__header .detail__title { font-size: 18px; }
.detail__header-text { display: flex; flex-direction: column; }
.detail__products { display: flex; flex-direction: column; }
.detail__added-to-cart {
  position: absolute; right: 0; bottom: 0; left: 0; display: flex; flex-direction: column; gap: 16px; padding: 16px;
  background: var(--wp-color-background); box-shadow: 0 0 40px rgb(27 27 32 / 50%);
}
.detail__added-to-cart-message { margin-bottom: 16px; color: #1b1b20; font-size: 14px; font-weight: 500; text-align: center; }
.detail__added-to-cart-error { color: #d32f26; font-size: 14px; text-align: center; }
.detail__added-to-cart-actions { display: flex; gap: 8px; }
.detail__added-to-cart-actions .button { flex: 1; }
.detail__added-to-cart-actions .button--secondary { border-color: transparent; background: #f5f5f5; color: #1b1b20; font-weight: 600; }
.email-form { display: flex; flex-direction: column; gap: 8px; }
.email-form__input-wrapper { position: relative; }
.email-form__input {
  display: block; width: 100%; height: 40px; padding: 7px 16px; border: 1px solid #d0d0d7; border-radius: 10px;
  color: #1b1b20; font: inherit; font-size: 16px; line-height: 24px; transition: border-color 150ms, background-color 150ms;
}
.email-form__input:focus-visible { outline: 2px solid #fff; outline-offset: 0; box-shadow: 0 0 0 4px #46453d; }
.email-form--invalid .email-form__input { border-color: #d32f26; }
.email-form__error { display: block; margin-top: 8px; padding: 0 16px; color: #d32f26; font-size: 12px; line-height: 16px; }
.email-form__error:empty { display: none; }
.email-form .button { margin-top: 16px; }
.product-card { display: flex; gap: 20px; padding: 20px; }
.product-card__left { flex: none; }
.product-card__image-link { position: relative; display: block; border: 1px solid #f9f9f9; border-radius: 10px; overflow: hidden; }
:is(.product-card__image, .product-card__image-placeholder) { display: block; object-fit: contain; block-size: var(--wp-product-image-size); inline-size: var(--wp-product-image-size); }
.product-card__image-placeholder { background: #f9f9f9; }
.product-card__right { display: flex; flex: 1 1 auto; flex-direction: column; justify-content: space-between; gap: 10px; min-width: 0; }
.product-card__title-link { display: block; color: inherit; text-decoration: none; }
.product-card__title { display: -webkit-box; overflow: hidden; font-size: 14px; font-weight: 500; line-height: 20px; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.product-card__price { display: flex; align-items: center; gap: 8px; font-size: 16px; line-height: 24px; }
:is(.product-card__current-price, .product-card__compare-price) { font-size: 14px; }
.product-card__current-price { font-weight: 500; }
.product-card__current-price--discounted { color: #b6433a; }
.product-card__compare-price { color: #1b1b20; text-decoration: line-through; opacity: 0.6; }
.product-card__sticker { display: block; color: #b6433a; font-size: 14px; font-weight: 500; }
.product-card__actions { display: flex; flex-direction: column; justify-content: flex-end; gap: 8px; }
.product-card__actions .button { display: flex; }
.variant-modal { z-index: 2147483647; position: fixed; inset: 0; transition: opacity 250ms; }
.variant-modal:not(.variant-modal--visible) { opacity: 0; }
.variant-modal__overlay { position: absolute; inset: 0; background: rgb(0 0 0 / 30%); }
.variant-modal__content {
  position: absolute; inset: auto 0 0; display: flex; flex-direction: column; max-height: 90%;
  outline: none; background: var(--wp-color-background); border-radius: 4px 4px 0 0;
  box-shadow: 0 0 1px rgb(27 27 32 / 10%), 0 0 32px rgb(27 27 32 / 20%);
  transform: translateY(0); transition: transform 250ms;
}
.variant-modal:not(.variant-modal--visible) .variant-modal__content { transform: translateY(100%); }
.variant-modal__header { display: flex; align-items: center; justify-content: space-between; padding: 14px 20px; border-bottom: 1px solid #ebebec; }
.variant-modal__title { color: #1b1b20; font-size: 18px; font-weight: 600; }
.variant-modal__close { width: 32px; height: 32px; border: 1px solid #d0d0d7; border-radius: 10px; background: #fff; color: #1b1b20; opacity: 0.5; }
.variant-modal__close:hover { opacity: 1; }
.variant-modal__close svg { width: 16px; height: 16px; }
.variant-modal__list { overflow-y: auto; list-style: none; }
.variant-modal__item { display: flex; align-items: center; gap: 16px; padding: 18px; border-bottom: 1px solid #ebebec; background: #fff; cursor: pointer; }
.variant-modal__item--disabled { opacity: 0.4; }
:is(.variant-modal__item-image, .variant-modal__item-image-placeholder) { flex: none; width: 52px; height: 52px; border-radius: 10px; object-fit: cover; }
.variant-modal__item-image-placeholder { background: #f9f9f9; }
.variant-modal__item-title { flex: 1; color: #1b1b20; font-size: 14px; font-weight: 500; }
.variant-modal__item-button { flex: none; }`;

const mobile = `
@media (max-width: ${mobileWidth}px) {
  .feed-panel { inset: 0 !important; width: 100%; max-height: none; border-radius: 0; --away: 100%; }
  .teaser__image { block-size: 56px; inline-size: 56px; }
  :is(.detail-view__content, .detail, .detail__content) { display: flex; flex: 1; flex-direction: column; }
  .detail__content { flex-basis: 0; }
  .detail__text-container { padding: 24px 16px; }
  .detail__action { padding: 0 16px 16px; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition-duration: 1ms !important; animation: none !important; }
}`;

/** The sheets of the feed. The CSS of the account comes last. */
export const feedSheets = (settings: FeedSettings) =>
  [
    panel + controls + list + detail + mobile,
    variables(settings),
    settings.css ?? "",
  ].map((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet;
  });
