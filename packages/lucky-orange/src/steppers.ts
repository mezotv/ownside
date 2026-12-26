import { isElement } from "@ownside/replay/dom";

/** Elements that a visitor can click many times without being annoyed. */
const repeatable = [
  "canvas",
  'input[type="number"]',
  'input[type="range"]',
  '[role="spinbutton"]',
  '[role="slider"]',
  '[role="scrollbar"]',
  ".ant-input-number",
  ".ant-input-number-handler",
  ".ant-slider",
  ".rc-slider",
  ".noUi-target",
  ".noUi-handle",
  ".MuiSlider-root",
  ".MuiSlider-thumb",
  ".chakra-numberinput",
  ".chakra-numberinput__stepper",
  ".chakra-numberinput__stepper--up",
  ".chakra-numberinput__stepper--down",
  ".chakra-slider",
  ".MuiNumberInput-incrementButton",
  ".MuiNumberInput-decrementButton",
  "[data-radix-slider-root]",
  "[data-radix-slider-thumb]",
  ".leaflet-control-zoom-in",
  ".leaflet-control-zoom-out",
  ".mapboxgl-ctrl-zoom-in",
  ".mapboxgl-ctrl-zoom-out",
].join(",");
const carousels = [
  '[aria-roledescription="carousel"]',
  ".carousel",
  ".slick-slider",
  ".swiper",
  ".swiper-container",
  ".splide",
  ".glide",
  ".flickity-enabled",
].join(",");
const buttons =
  'button, [role="button"], input[type="button"], input[type="submit"], a';

const pairs = (starts: readonly string[], ends: readonly string[]) =>
  starts.flatMap((start) => ends.map((end) => start + end));
const signs = ["plus", "minus"];
const steps = ["increase", "decrease", "increment", "decrement"];
const stepperClasses = new Set([
  ...steps,
  ...signs,
  ...pairs(["step-", "stepper-", "spinner-"], ["up", "down"]),
  ...pairs(["stepper-", "button-", "btn-"], signs),
  ...pairs(signs, ["-button", "-btn"]),
  ...pairs(["increment-", "decrement-"], ["button", "btn"]),
  ...pairs(["quantity-", "qty-", "number-"], ["stepper", ...signs, ...steps]),
  ...pairs(["quantity__", "quantity__button--"], signs),
  ...pairs(["input-number-", "number-input-"], ["up", "down"]),
  "zoom-in",
  "zoom-out",
]);
const arrowClasses = new Set([
  ...pairs(
    [
      "carousel-control-",
      "slick-",
      "swiper-button-",
      "splide__arrow--",
      "glide__arrow--",
    ],
    ["next", "prev"]
  ),
  "next",
  "previous",
  "prev",
]);
const stepperLabels = [
  ...steps,
  ...signs,
  "step up",
  "step down",
  "add one",
  "remove one",
  "subtract",
  "add quantity",
  "remove quantity",
  "zoom in",
  "zoom out",
];
const arrowLabels = ["next", "previous", "prev"];
const longestLabel = 80;

const labelOf = (element: Element) =>
  (
    element.getAttribute("aria-label") ||
    element.getAttribute("title") ||
    element.getAttribute("value") ||
    ("value" in element ? String(element.value) : "") ||
    (element.textContent ?? "")
  )
    .trim()
    .slice(0, longestLabel)
    .toLowerCase();
const hasClass = (element: Element, names: ReadonlySet<string>) =>
  [...element.classList].some((name) => names.has(name));
const hasLabel = (element: Element, labels: readonly string[]) => {
  const label = labelOf(element);
  return labels.some((part) => label.includes(part));
};
const isLabelled = (element: Element) =>
  element.matches(buttons) ||
  ["aria-label", "title", "value"].some((name) => element.getAttribute(name)) ||
  "value" in element;
const isArrow = (element: Element) => {
  if (
    !hasClass(element, arrowClasses) &&
    !(isLabelled(element) && hasLabel(element, arrowLabels))
  ) {
    return false;
  }
  const carousel = element.closest(carousels);
  return carousel !== null && carousel !== element;
};

const isRepeatable = (element: Element) =>
  element.matches(repeatable) ||
  hasClass(element, stepperClasses) ||
  (element.matches(buttons) && hasLabel(element, stepperLabels)) ||
  isArrow(element);

/** Whether repeated clicks on this path are normal use. */
export const invitesRepeats = (path: readonly EventTarget[]) =>
  path.some(
    (item) =>
      "nodeType" in item &&
      // SAFETY: Only nodes have a node type.
      isElement(item as Node) &&
      // SAFETY: The check before this one found an element.
      isRepeatable(item as Element)
  );
