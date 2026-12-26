/** Templates that adapt to the screen are a grid of blocks with cells. */
const wrapper = ".ins-preview-wrapper";
const block = ".ins-layout-block-wrapper";
const cell = ".ins-layout";
const third = "calc(100% / 3)";

type Layout = Record<string, string>;
const nth = (selector: string, place: number) =>
  `${selector}:nth-child(${place})`;
const wide = "width:100%";
const half = "width:50%";
const wrapped = "flex-wrap:wrap;width:50%";
const first = nth(block, 1);
const second = nth(block, 2);
const last = nth(block, 3);

/** Every grid that Insider's editor offers and that is more than one row. */
const layouts = {
  "2-2": { [cell]: half },
  "3-2": { [`${first} ${cell}`]: half },
  "3-3": { [`${second} ${cell}`]: half },
  "3-4": {
    [block]: half,
    [first]: `${wrapped};float:left`,
    [second]: "min-height:80px;width:50%",
  },
  "3-5": {
    [first]: "float:left;min-height:80px;width:50%",
    [second]: wrapped,
  },
  "3-6": { [cell]: `width:${third}` },
  "4-10": { [`${first} ${cell}`]: `width:${third}` },
  "4-11": { [block]: wrapped, [`${block} ${cell}`]: wide },
  "4-12": { [block]: wrapped, [`${block} ${cell}`]: wide },
  "4-13": {
    [block]: wrapped,
    [`${first} ${cell}:nth-child(-n+2)`]: half,
    [`${first} ${nth(cell, 3)}`]: wide,
  },
  "4-14": {
    [block]: wrapped,
    [`${first} ${nth(cell, 1)}`]: wide,
    [`${first} ${cell}:is(:nth-child(2),:nth-child(3))`]: half,
  },
  "4-15": {
    [block]: wrapped,
    [`${second} ${cell}:nth-child(-n+2)`]: half,
    [`${second} ${nth(cell, 3)}`]: wide,
  },
  "4-16": {
    [block]: wrapped,
    [`${second} ${nth(cell, 1)}`]: wide,
    [`${second} ${cell}:is(:nth-child(2),:nth-child(3))`]: half,
  },
  "4-17": {
    [block]: wrapped,
    [first]: "float:left",
    [last]: wide,
    [second]: "min-height:80px",
  },
  "4-18": {
    [block]: wrapped,
    [first]: "float:left;min-height:80px",
    [last]: wide,
  },
  "4-19": {
    [block]: wrapped,
    [first]: wide,
    [last]: "min-height:80px",
    [second]: "float:left",
  },
  "4-2": { [`${first} ${cell}`]: half },
  "4-20": {
    [block]: wrapped,
    [first]: wide,
    [second]: "float:left;min-height:80px",
  },
  "4-21": { [cell]: "width:25%" },
  "4-3": { [`${second} ${cell}`]: half },
  "4-4": { [`${last} ${cell}`]: half },
  "4-5": { [block]: `width:${third}`, [first]: "flex-wrap:wrap" },
  "4-6": { [block]: `width:${third}`, [second]: "flex-wrap:wrap" },
  "4-7": { [block]: `width:${third}`, [last]: "flex-wrap:wrap" },
  "4-8": { [cell]: half },
  "4-9": { [`${second} ${cell}`]: `width:${third}` },
} satisfies Record<string, Layout>;
/** Layouts whose blocks stand next to each other. */
const inColumns = [
  "3-4",
  "3-5",
  "3-6",
  "4-11",
  "4-12",
  "4-13",
  "4-14",
  "4-15",
  "4-16",
  "4-5",
  "4-6",
  "4-7",
];

const of = (name: string) => `[data-selected-layout="layout-${name}"]`;
const layoutRules = () =>
  Object.entries(layouts)
    .flatMap(([name, parts]) =>
      Object.entries(parts).map(
        ([part, rules]) => `${wrapper} div${of(name)} ${part}{${rules}}`
      )
    )
    .join("");

interface Corner {
  /** The blocks that touch a rounded corner of the template. */
  block: string;
  cell: string;
  layouts: string[];
}
const start = `${block}:first-of-type`;
const end = `${block}:last-of-type`;
const middle = `${block}:nth-of-type(2)`;
const between = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `4-${from + index}`);
// Only the outer cells keep the rounded corners of the template.
const topRight: Corner[] = [
  {
    block: start,
    cell: ":last-of-type",
    layouts: [
      "3-4",
      "3-5",
      ...between(11, 13),
      ...between(15, 16),
      ...between(5, 7),
    ],
  },
  { block: start, cell: ":nth-of-type(2)", layouts: ["4-14"] },
  { block: start, cell: "", layouts: ["4-17", "4-18"] },
  { block: middle, cell: ":last-of-type", layouts: ["4-19", "4-20"] },
];
const bottomLeft: Corner[] = [
  { block: end, cell: ":last-of-type", layouts: ["3-4", "4-5", "4-6"] },
  {
    block: end,
    cell: ":first-of-type",
    layouts: ["3-5", ...between(11, 14), "4-16", "4-7"],
  },
  { block: end, cell: ":nth-of-type(2)", layouts: ["4-15"] },
  { block: end, cell: "", layouts: ["4-19", "4-20"] },
  { block: middle, cell: ":first-of-type", layouts: ["4-17", "4-18"] },
];
const cornerRules = (corners: Corner[], side: string) =>
  corners
    .map((corner) => {
      const area = `${wrapper} :is(${corner.layouts.map(of).join(",")}) ${corner.block}`;
      const inner = corner.cell ? `,${area} ${cell}${corner.cell}` : "";
      return `${area}${inner}{border-${side}-radius:initial!important}`;
    })
    .join("");

const page = `${wrapper} .ins-responsive-banner-inner`;
const generalRules = `
${wrapper} ${block} { display: flex !important; min-height: 20px; width: 100% }
${wrapper} .ins-wrap-layout-quadruple :is(${cell},.ins-layout-wrapper) { height: inherit }
${wrapper} div:is(${inColumns.map(of).join(",")}) .ins-layout-wrapper { display: flex !important }
@media (max-width:768px) {
  .ins-responsive-banner-element-container > .ins-element-wrap > .ins-layout-wrapper {
    flex-direction: column !important } }
@media (min-width:250px) {
  :not(#template-container) > ${wrapper} :is(.arrange-dimensions-height,.arrange-dimensions-width) {
    display: none !important } }
${wrapper} .ins-example-element { visibility: hidden }
${wrapper}:not(${wrapper}-0) .ab-dynamic-attribute-close .svg-icon { display: none }
${wrapper} ${cell}:not(.ins-preview-wrapper-0 ${cell},.ins-recommender-body ${cell},.ins-web-smart-recommender-cross-platform ${cell}) {
  border-right: none !important }
${wrapper} .ins-element-close-button[close-button-with-icons] { right: 0; top: 0 }
${wrapper} .ins-element-close-button[close-button-with-icons] .ins-element-content {
  aspect-ratio: 1; background-color: #00000000; background-size: cover; font-size: 0 !important }
${wrapper} .ins-element-close-button[close-button-with-icons] .ins-element-content svg {
  overflow: visible !important; width: inherit }
${wrapper} [id*=close-button] svg, ${wrapper} [id*=close-button] svg * {
  color: inherit !important; fill: currentColor !important; stroke: currentColor !important }
${wrapper} .ins-coupon-element-content button.ins-element-copy-to-clipboard-button {
  cursor: pointer; font: inherit; text-align: inherit }
${wrapper} div[data-product-name=RESPONSIVE_BANNER] button.ins-element-copy-to-clipboard-button {
  background-color: transparent; padding: 0 }
${wrapper} .ins-choice-container > label { text-align: left; width: 100% }
${wrapper} .ins-choice-container { justify-content: flex-start; max-width: 100%; overflow: hidden }
${wrapper} .ins-choice-options { text-align: left }
${wrapper} .ins-checkbox-default ~ label:before, ${wrapper} .ins-checkbox-default ~ label:after {
  background-image: none; background-size: 100%; filter: invert(0) }
.ins-sr-only { border: 0 !important; clip: rect(0,0,0,0); height: 1px !important; margin: -1px;
  overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px !important }
${page} .ins-slider { color: #fff; overflow: hidden; position: relative; width: 100% }
${page} .ins-slider-container { align-items: flex-start; display: flex !important;
  position: relative; transition: transform .5s ease-in }
${page} .ins-slider-padding { padding: 10px }
${page} .ins-slider-padding > div { max-width: 625px; padding: 2px; width: 100% }
${page} .ins-slider-page { visibility: hidden }
${page} .ins-slider-page.ins-active-slide { background-position: 50% 50%; visibility: visible }
`;

/** The rules for templates that adapt to every screen. */
export const layoutStyles = () =>
  [
    generalRules,
    layoutRules(),
    cornerRules(topRight, "top-right"),
    cornerRules(bottomLeft, "bottom-left"),
  ].join("");
