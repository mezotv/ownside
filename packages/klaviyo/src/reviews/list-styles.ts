const R = "--kl-reviews-reviews";
const main = `color: var(${R}-primary-font-color); font-family: var(${R}-primary-font-font-family);
  font-weight: var(${R}-primary-font-font-weight);`;
const size = `var(${R}-primary-font-font-size, 14px)`;
const small = `var(${R}-secondary-font-font-size, 14px)`;
const accent = `var(${R}-accent-color)`;
const fill = `var(${R}-button-color, ${accent})`;
const soft = `var(${R}-secondary-background-color, #ededed)`;
const mild = `var(${R}-secondary-background-color, #e9e9eb)`;
const filterSize = `var(${R}-filter-button-font-font-size, calc(${size} * 0.86))`;
const filterColor = `var(${R}-filter-button-font-color, var(${R}-primary-font-color))`;
const filterBack = `var(${R}-filter-button-background-color,
    color-mix(in srgb, var(${R}-primary-font-color) 10%, transparent))`;

const summary = `
#fulfilled-reviews-list, #fulfilled-reviews-summary, #klaviyo-reviews-list, #klaviyo-reviews-summary { margin: 0 auto; max-width: 1250px; padding: 0 25px; }
.reviews_all_container { padding: 10px; }
.reviews_all_container .kl_reviews__stars_badge { display: block; white-space: nowrap; }
.reviews_all_container .kl_reviews__stars_badge svg + svg { margin-left: var(${R}-star-spacing, 0); }
.kl_reviews__stars_badge .kl_reviews__star--fill { stop-color: var(${R}-star-color); }
.kl_reviews__stars_badge .kl_reviews__star--empty { stop-color: var(${R}-empty-star-color); }
.kl_reviews__summary.kl_reviews__summary {
  ${main}
  margin: var(${R}-widget-margin-top) var(${R}-widget-margin-right) 0 var(${R}-widget-margin-left);
}
.kl_reviews__summary h2.kl_reviews__summary__header {
  ${main}
  border-bottom: 1px solid ${soft}; font-size: calc(${size} * 1.43);
  font-weight: calc(var(${R}-primary-font-font-weight) * 1.75); line-height: 1.22; margin-bottom: 24px;
  padding-bottom: 8px;
}
[class^="kl_reviews__summary__grid"] { display: grid; gap: 0 24px; }
[class^="kl_reviews__summary__grid"] > div { margin-bottom: 24px; }
[class^="kl_reviews__summary__rating"] { display: grid; }
[class^="kl_reviews__summary__rating"]:only-child { grid-column: 1 / -1; margin-inline: auto; width: 100%; }
.kl_reviews__summary__average_and_stars {
  align-items: center; display: flex; flex-wrap: wrap; gap: 24px; justify-content: center; margin-bottom: 32px;
}
.kl_reviews__summary__average { align-items: baseline; display: flex; }
.kl_reviews__summary__average_value {
  font-size: calc(${size} * 3.43); font-weight: calc(var(${R}-primary-font-font-weight) * 1.75); line-height: 1.2;
  margin-right: 10px;
}
.kl_reviews__summary__average_denominator {
  color: var(${R}-secondary-font-color); font-size: calc(${small} * 1.43);
  font-weight: calc(var(${R}-secondary-font-font-weight) * 1.75);
}
.kl_reviews__summary__stars { display: flex; flex-direction: column; min-width: 120px; }
.kl_reviews__summary__stars .kl_reviews__stars_badge { margin-bottom: 5px; }
.kl_reviews__summary__stars__count { color: var(${R}-secondary-font-color); font-size: calc(${small} * 0.86); font-weight: 500; }
.kl_reviews__histogram {
  display: flex; flex-direction: column; gap: 12px; margin: 0 auto 24px; max-width: 290px; width: 100%;
}
.kl_reviews__histogram__row {
  align-items: center; color: var(${R}-secondary-font-color); display: flex;
  font-family: var(${R}-secondary-font-font-family);
  font-size: calc(var(${R}-secondary-font-font-size) * 0.71);
  font-weight: var(${R}-secondary-font-font-weight);
}
.kl_reviews__histogram__clickable_row { cursor: pointer; }
.kl_reviews__histogram__clickable_row:hover > span { color: ${accent}; text-decoration: underline; }
.kl_reviews__histogram__rating { margin-right: 2px; font-weight: calc(var(${R}-secondary-font-font-weight) * 1.75); }
.kl_reviews__histogram__bar--background { background: var(${R}-empty-star-color); border: 1px solid transparent; border-radius: 3px; box-sizing: border-box; flex: 1; height: 8px; margin-left: 5px; overflow: hidden; }
.kl_reviews__histogram__bar--foreground { background: var(${R}-star-color); border-radius: 3px; height: 100%; }
.kl_reviews__histogram__value { margin-left: 5px; text-align: right; width: 29px; }
.kl_reviews__summary__image_grid { align-self: center; }
[class^="kl_reviews__summary__image_container"] {
  border-radius: var(${R}-summary-images-corner-radius, 0); display: grid; gap: 2px;
  grid-template-columns: repeat(3, 1fr); overflow: hidden;
}
.kl_reviews__summary__image_container--few_images {
  display: flex; gap: 8px; justify-content: center; max-height: 150px;
}
.kl_reviews__summary_image { aspect-ratio: 1; cursor: pointer; max-height: 150px; width: 100%; }
.kl_reviews__summary__image_container--few_images .kl_reviews__summary_image { width: auto; }
.kl_reviews__summary_image img { height: 100%; object-fit: cover; width: 100%; }
.kl_reviews__answers_grid {
  align-items: center; display: flex; flex-wrap: wrap; gap: 24px; justify-content: center;
}
.kl_reviews__answers_grid > div { margin-bottom: 24px; max-width: 260px; text-align: center; width: 100%; }
.kl_reviews__summary__custom_question__question--range, .kl_reviews__summary__custom_question__question--text {
  display: block; font-size: 12px; font-weight: 600; line-height: 1.33; margin-bottom: 8px;
}
.kl_reviews__summary__custom_question__question--text { margin-bottom: 3px; }
.kl_reviews__summary__custom_question__question--range { line-height: normal; margin-bottom: 16px; }
.kl_reviews__custom_question_answer .kl_reviews__custom_question__question--range { margin-bottom: 12px; }
.kl_reviews__custom_question__answer--range { line-height: 1; }
.kl_reviews__summary__custom_question__answer--text { font-size: calc(${size} * 0.86); line-height: 1.33; margin-top: 12px; }
.kl_reviews__summary__custom_question_response { display: inline-block; padding-left: 3px; }
[class*="custom_question"] svg { display: block; max-width: 100%; overflow: visible; }
[class*="custom_question"] rect { fill: ${soft}; }
[class*="custom_question"] circle { fill: ${accent}; }
[class*="custom_question__answer--range"] {
  display: flex; font-size: 10px; justify-content: space-between; margin-top: 0;
}
[class*="custom_question__answer--range"] > :first-child { flex: 1 0 0; text-align: left; }
[class*="custom_question__answer--range"] > :last-child { flex: 1 0 0; text-align: right; }
.kl_reviews__clickable_answer { cursor: pointer; }
.kl_reviews__clickable_answer:hover { color: ${accent}; text-decoration: underline; }
.kl_reviews__answers__view_all { display: flex; justify-content: center; }
.kl_reviews__summary button.kl_reviews__button--outline {
  background: none; border: var(${R}-button-border-style, solid) 1px var(${R}-button-border-color, currentColor);
  border-radius: var(${R}-button-corner-radius); color: ${fill}; cursor: pointer; font: 700 12px/15px inherit;
  margin-bottom: 30px; padding: 8px 12px;
}
@media (min-width: 700px) { .kl_reviews__answers_grid > div { width: calc(50% - 24px); } }
@media (min-width: 1000px) {
  .kl_reviews__answers_grid > div { width: calc(33.333% - 16px); }
  .kl_reviews__summary__grid--1-2 { display: flex; justify-content: center; }
  .kl_reviews__summary__grid--1-2 .kl_reviews__summary__rating--1 { flex-basis: 33%; }
  .kl_reviews__summary__grid--2-1 { grid-template-columns: 2fr 1fr; }
  .kl_reviews__summary__grid--2-1 .kl_reviews__histogram,
  .kl_reviews__summary__grid--2-1 .kl_reviews__summary__average_and_stars { margin-bottom: 0; }
  .kl_reviews__summary__rating--1-1 { gap: 24px; grid-template-columns: 1fr 1fr; }
  [class^="kl_reviews__summary__rating"] > :only-child { grid-column: 1 / -1; }
}
`;

const filters = `
.kl_reviews__reviews_list button, .kl_reviews__reviews_list select, .kl_reviews__reviews_list input {
  appearance: none; border: 0; font: inherit; letter-spacing: inherit; margin: 0; text-transform: none;
}
.kl_reviews__reviews_list button { background: none; color: inherit; cursor: pointer; padding: 0; }
.kl_reviews__reviews_list {
  ${main}
  font-size: ${size};
  margin: 0 var(${R}-widget-margin-right) var(${R}-widget-margin-bottom) var(${R}-widget-margin-left);
}
[class^="kl_reviews__list__tabs"] {
  border-bottom: 1px solid ${soft}; display: flex; flex-flow: row-reverse wrap; gap: 24px;
  justify-content: space-between; margin-bottom: 16px;
}
.kl_reviews__list__tabs--all_reviews { flex-direction: row; }
.kl_reviews__list__tab_buttons { display: flex; flex-wrap: wrap; }
.kl_reviews__reviews_list button.kl_reviews__list__tab {
  font-size: calc(${size} * 1.43); font-weight: calc(var(${R}-primary-font-font-weight) * 1.75); padding: 8px 8px 13px;
  position: relative;
}
.kl_reviews__list__tab small { font-size: calc(${size} * 0.86); font-weight: 400; margin-left: 6px; }
.kl_reviews__list__tab--active::after {
  background: ${accent}; border-radius: 5px; content: ""; height: 5px; inset: auto 0 0; position: absolute;
}
.kl_reviews__button_bar { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.kl_reviews__reviews_list button.kl_reviews__button {
  background: ${fill}; border: 0 var(${R}-button-border-style, none) var(${R}-button-border-color, transparent);
  border-radius: var(${R}-button-corner-radius); border-width: 1px; color: var(${R}-button-font-color);
  font-family: var(${R}-button-font-font-family); font-size: var(${R}-button-font-font-size, 12px);
  font-weight: var(${R}-button-font-font-weight); line-height: 1.25; margin-bottom: 20px;
  padding: var(${R}-button-inner-padding-top) var(${R}-button-inner-padding-right)
    var(${R}-button-inner-padding-bottom) var(${R}-button-inner-padding-left);
}
@media (hover: hover) {
  .kl_reviews__reviews_list button.kl_reviews__button:hover { background: var(${R}-button-hover-color, ${fill}); }
}
.reviews_all_container :focus-visible { outline: 2px solid ${fill}; outline-offset: 1px; }
.kl_reviews__filters {
  align-items: center; display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px;
  padding: var(${R}-filter-button-border-width, 1px);
}
.kl_reviews__search, .kl_reviews__filters__pill { display: inline-flex; position: relative; }
.kl_reviews__reviews_list .kl_reviews__search input, .kl_reviews__filters__pill select,
.kl_reviews__filters__pill button {
  background: ${filterBack};
  border-radius: var(${R}-filter-button-corner-radius, var(${R}-filter-button-corner-radius-fallback));
  box-shadow: 0 0 0 var(${R}-filter-button-border-width, 1px) var(${R}-filter-button-border-color, transparent);
  box-sizing: border-box; color: ${filterColor};
  font-family: var(${R}-filter-button-font-font-family, var(${R}-primary-font-font-family));
  font-size: ${filterSize}; font-weight: var(${R}-filter-button-font-font-weight, 500);
  letter-spacing: var(${R}-filter-button-letter-spacing); line-height: 1.5; min-height: 36px; padding: 8px 16px;
}
.kl_reviews__reviews_list .kl_reviews__search input { box-sizing: content-box; min-height: 20px; width: 180px; }
.kl_reviews__reviews_list .kl_reviews__search input::placeholder {
  color: var(${R}-filter-placeholder-text-color, inherit); opacity: 1;
}
.kl_reviews__reviews_list .kl_reviews__search input.kl_reviews__input_with_search_icon { padding-left: 38px; }
.kl_reviews__search_icon { left: 16px; position: absolute; top: 50%; transform: translateY(-50%); }
.kl_reviews__search_icon svg { display: block; }
.kl_reviews__filters__pill select { padding-right: 36px; }
.kl_reviews__filters__pill > svg {
  pointer-events: none; position: absolute; right: 16px; top: 50%; transform: translateY(-50%);
}
.kl_reviews__active_filter select, .kl_reviews__active_filter button, .kl_reviews__active_filter input {
  box-shadow: 0 0 0 1px ${filterColor};
}
.kl_reviews__pill_mark:not(:empty) { margin-right: 6px; }
.kl_reviews__additional_filters fieldset { border: 0; margin: 0; padding: 0; }
.kl_reviews__filters__custom_question_label { font-weight: 700; margin-bottom: 12px; }
.kl_reviews__filter_info {
  align-items: center; color: var(${R}-secondary-font-color); display: flex; font-size: 12px; margin-bottom: 20px;
}
.kl_reviews__clear_filter__divider { margin: 0 8px; }
hr.kl_reviews__filter_info__divider { border: 0; border-top: 1px solid ${soft}; margin: 4px 0 24px; }
@media (max-width: 700px) {
  [class^="kl_reviews__list__tabs"] { flex-direction: column; }
  .kl_reviews__search, .kl_reviews__reviews_list .kl_reviews__search input { width: 100%; }
}
`;

const items = `
.kl_reviews__list_container { min-height: 200px; position: relative; }
.kl_reviews__list_empty_state__container { align-items: center; display: flex; flex-direction: column; }
.kl_reviews__reviews_list .kl_reviews__list_empty_state { ${main} margin: 0; padding: 1em 1em 8px; text-align: center; }
.kl_reviews__list_empty_state__container p.kl_reviews__list_empty_state { padding-block: 0; }
.kl_reviews__list_empty_state__container button.kl_reviews__button { margin-top: 24px; }
.kl_reviews__load_more_button { display: flex; justify-content: center; }
.kl_reviews__list_loading__overlay {
  background: color-mix(in srgb, var(${R}-primary-background-color, #fff) 40%, transparent); display: flex; inset: 0;
  justify-content: center; padding-top: 100px; position: absolute; z-index: 1;
}
.kl_reviews__list_loading__spinner { height: 46px; position: relative; width: 46px; }
.kl_reviews__list_loading__spinner div {
  animation: kl_reviews__spin 1.2s linear infinite; border: 3px solid transparent; border-radius: 50%;
  border-top-color: var(${R}-primary-font-color); box-sizing: border-box; inset: 8px; position: absolute;
}
.kl_reviews__list_loading__spinner div:nth-child(n + 2) { animation-delay: -0.2s; opacity: 0.4; }
@keyframes kl_reviews__spin { to { transform: rotate(1turn); } }
.kl_reviews__review_item {
  border-bottom: 1px var(${R}-division-lines-style, none) var(${R}-division-lines-color, currentColor);
  margin-bottom: 30px; padding-bottom: 10px;
}
.kl_reviews__review_item > div { display: flex; flex-direction: column; gap: 16px; }
.kl_reviews__review_stars_and_time { align-items: center; display: flex; justify-content: space-between; }
.kl_reviews__time_badge { align-items: center; display: flex; gap: 8px; }
.kl_reviews__review__timestamp, .kl_reviews__review__order_timestamp {
  color: var(${R}-secondary-font-color); font-size: calc(${small} * 0.86);
}
.kl_reviews__review__title {
  font-size: calc(${small} * 1.14); font-weight: calc(var(${R}-secondary-font-font-weight) * 1.5);
}
.kl_reviews__review__author, .kl_reviews__review__verified, .kl_reviews__review__incentive,
.kl_reviews__store_review_badge { align-items: center; display: flex; }
.kl_reviews__review__author { flex-wrap: wrap; font-size: calc(${small} * 0.86); gap: 8px; margin-bottom: 6px; }
.kl_reviews__review__verified, .kl_reviews__review__incentive, .kl_reviews__store_review_badge { gap: 4px; }
.kl_reviews__review__verified svg, .kl_reviews__review__incentive svg, .kl_reviews__store_review_badge svg {
  color: ${accent};
}
.kl_reviews__review_item p { font-size: ${size}; margin: 0 0 8px; }
.kl_reviews__review_item p.kl_reviews__review__content,
.kl_reviews__review_item p.kl_reviews__review__response_content { white-space: pre-line; }
.kl_reviews__review_item p.kl_reviews__review__variant {
  color: var(${R}-secondary-font-color); margin-top: 12px;
}
.kl_reviews__review__attributes {
  align-items: start; display: flex; flex-wrap: wrap; font-size: calc(${small} * 0.86); gap: 24px;
}
.kl_reviews__custom_question_answer strong { display: block; font-weight: 600; margin-bottom: 8px; }
.kl_reviews__review__image_row { display: flex; flex-wrap: wrap; gap: 14px; }
.kl_reviews__review__image_container {
  cursor: zoom-in; height: var(${R}-review-images-size, 100px); width: var(${R}-review-images-size, 100px);
}
.kl_reviews__review__image_container img {
  border-radius: var(${R}-review-images-corner-radius, 10px); height: 100%; margin: 4px 4px 4px 0;
  object-fit: cover; width: 100%;
}
.kl_reviews__video_container { position: relative; }
.kl_reviews__video_overlay {
  background: rgb(0 0 0 / 30%); color: #fff; display: grid; inset: 0; place-items: center; pointer-events: none;
  position: absolute;
}
.kl_reviews__review__response {
  font-size: calc(${small} * 0.86); padding-left: 24px;
}
.kl_reviews__review_item p.kl_reviews__review__response_title { font-size: calc(${size} * 0.86); margin-bottom: 4px; padding-left: 8px; }
.kl_reviews__review_item p.kl_reviews__review__response_content {
  background: ${mild}; border-radius: 12px; display: inline-block; margin: 0; padding: 8px;
}
.kl_reviews__review__edited, .kl_reviews__review__incentive { position: relative; }
.kl_reviews__review__edited__tooltip, .kl_review_incentive_tooltip {
  background: #1f2937; border-radius: 8px; bottom: calc(100% + 8px); color: #f3f4f6; font-size: 12px;
  line-height: 1.6; padding: 12px; position: absolute; text-align: center; width: 150px; z-index: 2;
}
.kl_reviews__review__edited__tooltip { right: -12px; }
.kl_review_incentive_tooltip { left: 0; }
.kl_reviews__review__product_card { display: flex; }
.kl_reviews__review_item a.kl_reviews__review__product_card__container {
  align-items: center; border: 1px solid ${mild}; border-radius: 6px; color: inherit; display: flex; gap: 16px;
  text-decoration: none;
}
.kl_reviews__review__product_card__container img {
  border-radius: 6px 0 0 6px; height: 64px; object-fit: cover; width: 64px;
}
.kl_reviews__review__product_card__details__review_info {
  color: var(${R}-secondary-font-color); font-size: var(${R}-secondary-font-font-size, 14px);
}
.kl_reviews__review__product_card__details__name { line-height: 1.29; margin-bottom: 8px; }
.kl_reviews__review__product_card__carat { padding-right: 12px; }
`;

export const listStyles = [summary, filters, items].join("\n");
