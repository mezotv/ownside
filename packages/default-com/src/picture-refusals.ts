import {
  controlsOf,
  isArea,
  isControl,
  isInput,
  isSelect,
} from "./form-dom.js";
import type { Control } from "./form-dom.js";

const plain = new Set([
  "button",
  "checkbox",
  "hidden",
  "image",
  "radio",
  "reset",
  "submit",
]);
const bitmap = /^\s*(?:blob:|data:image\/(?!svg\+xml))/iu;
const inlineBitmap = /url\(\s*["']?data:image\/(?!svg\+xml)[^)"']{2048,}/iu;
const localBitmap = /url\(\s*["']?blob:/iu;
const editable = '[contenteditable]:not([contenteditable="false"])';
const vectorImages = new Set(["feimage", "image", "use"]);
const imageStyles = [
  "background-image",
  "border-image-source",
  "mask-image",
  "-webkit-mask-image",
];

/** Fields that can show what a visitor entered. */
export const valueControls = (form: HTMLFormElement) =>
  [...form.querySelectorAll("input,select,textarea")]
    .filter(isControl)
    .filter(
      (control) =>
        isArea(control) || isSelect(control) || !plain.has(control.type)
    );
const isChangedList = (list: HTMLSelectElement) => {
  const options = [...list.options];
  let initial = options.filter(({ defaultSelected }) => defaultSelected);
  if (!list.multiple) {
    initial = initial.slice(-1);
    if (initial.length === 0 && list.size <= 1) {
      initial = options.filter(({ disabled }) => !disabled).slice(0, 1);
    }
  }
  return options.some((option) => option.selected !== initial.includes(option));
};
const hasChangedChoice = (form: HTMLFormElement) =>
  controlsOf(form).some(
    (control) =>
      (isSelect(control) && isChangedList(control)) ||
      (isInput(control) &&
        (control.type === "checkbox" || control.type === "radio") &&
        control.checked !== control.defaultChecked)
  );
const hasText = (control: Control) =>
  !isSelect(control) &&
  control.type !== "color" &&
  control.type !== "range" &&
  control.value !== "";
/** Browsers put earlier choices back after a reload. */
const isRestored = () => {
  const [entry] = performance.getEntriesByType("navigation");
  return (
    entry instanceof PerformanceNavigationTiming &&
    (entry.type === "back_forward" || entry.type === "reload")
  );
};
const showsBitmap = (element: Element) => {
  const address =
    element.getAttribute("href") ?? element.getAttribute("xlink:href") ?? "";
  if (
    (vectorImages.has(element.localName.toLowerCase()) &&
      bitmap.test(address)) ||
    (element.localName === "img" &&
      bitmap.test(element.getAttribute("src") ?? "")) ||
    inlineBitmap.test(element.getAttribute("style") ?? "")
  ) {
    return true;
  }
  const styles = getComputedStyle(element);
  return imageStyles.some((name) =>
    localBitmap.test(styles.getPropertyValue(name))
  );
};
const isScrolled = ({ scrollLeft, scrollTop }: Element) =>
  scrollLeft !== 0 || scrollTop !== 0;
/** Frames are left out, which moves the fields that follow them. */
const hasFrameAhead = (form: HTMLFormElement) => {
  const last = valueControls(form).at(-1);
  return [...form.querySelectorAll("iframe")].some((frame) => {
    const { height, width } = frame.getBoundingClientRect();
    return (
      last !== undefined &&
      // oxlint-disable-next-line no-bitwise -- the DOM answers with a bit mask
      (frame.compareDocumentPosition(last) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
        0 &&
      width > 0 &&
      height > 0 &&
      !["absolute", "fixed"].includes(getComputedStyle(frame).position)
    );
  });
};

/** Why a form could show something about the visitor, if it does. */
export const refusalOf = (form: HTMLFormElement, isTouched: boolean) => {
  const elements = [...form.querySelectorAll("*")];
  const all = [form, ...elements];
  const checks: [string, () => boolean][] = [
    ["touched", () => isTouched],
    ["design_mode", () => form.ownerDocument.designMode === "on"],
    [
      "editable_region",
      () =>
        form.closest(editable) !== null ||
        form.querySelector(editable) !== null,
    ],
    ["shadow_root", () => elements.some(({ shadowRoot }) => shadowRoot)],
    ["canvas_or_video", () => form.querySelector("canvas,video") !== null],
    ["scripted_choice", () => hasChangedChoice(form) && !isRestored()],
    ["visitor_image", () => all.some(showsBitmap)],
    [
      "scrolled",
      () => all.some((element) => !isControl(element) && isScrolled(element)),
    ],
    [
      "holds_value",
      () => valueControls(form).some(hasText) || hasChangedChoice(form),
    ],
    ["frame_ahead", () => hasFrameAhead(form)],
  ];
  return checks.find(([, applies]) => applies())?.[0];
};
