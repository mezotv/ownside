import { canvasPicture } from "./canvas.js";
import type { CanvasSettings } from "./canvas.js";
import { absoluteCss, absoluteUrl, sheetText } from "./css.js";
import { frameDocument, isTag } from "./dom.js";
import { frameAddress } from "./frame-address.js";
import { isControl } from "./privacy.js";
import type { Privacy } from "./privacy.js";
import type { Attributes, AttributeValue } from "./protocol.js";

export interface CaptureOptions {
  /** Embed readable external stylesheets. Defaults to true. */
  inlineStylesheet?: boolean;
  /** Embed loaded same-origin images. Defaults to false. */
  inlineImages?: boolean;
  /** Include canvas pixels. Defaults to false. */
  recordCanvas?: boolean;
  /** Image sampling used when recordCanvas is set. */
  canvas?: CanvasSettings;
  /** Put the pixels of a canvas in snapshots too. Defaults to true. */
  canvasPictures?: boolean;
  dataURLOptions?: { type?: string; quality?: number };
  /**
   * `"rrweb"` keeps the parsed rules of style elements in `_cssText` and
   * describes blocked elements by size and class only, as rrweb itself does.
   * `"rrweb-alpha"` is the format of early 2.0 versions. It keeps the rules in
   * the text of style elements and records the text inside a textarea.
   */
  layout?: "rrweb" | "rrweb-alpha";
}

const urlAttributes = new Set(["src", "href", "xlink:href", "poster"]);
const srcsetCandidate = /(?<url>[^\s,](?:\S*[^\s,])?)(?<size>\s+[^,]+)?/gu;
const absoluteSrcset = (value: string, base: string) =>
  Array.from(
    value.matchAll(srcsetCandidate),
    ({ groups }) =>
      `${absoluteUrl(groups?.url ?? "", base)}${groups?.size?.trimEnd() ?? ""}`
  ).join(", ");

/** Transform one content attribute, or return undefined to omit it. */
export const attributeValue = (
  element: Element,
  name: string,
  value: string,
  privacy: Privacy
): AttributeValue | undefined => {
  const base = element.ownerDocument.baseURI;
  if (
    name === "autoplay" &&
    (isTag(element, "video") || isTag(element, "audio"))
  ) {
    return;
  }
  // The document inside is recorded as its own tree, where the privacy rules apply.
  if (name === "srcdoc") {
    return;
  }
  if (name === "value" && isControl(element)) {
    return privacy.input(element.value || value, element);
  }
  const masked = privacy.attribute(
    name,
    frameAddress(element, name, value),
    element
  );
  if (urlAttributes.has(name)) {
    return absoluteUrl(masked, base);
  }
  if (name === "srcset") {
    return absoluteSrcset(masked, base);
  }
  if (name === "style") {
    return absoluteCss(masked, base);
  }
  if (name === "data" && isTag(element, "object")) {
    return absoluteUrl(masked, base);
  }
  return masked;
};

const imageData = (image: HTMLImageElement, options: CaptureOptions) => {
  if (!image.complete || !image.naturalWidth) {
    return;
  }
  const canvas = image.ownerDocument.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  try {
    canvas.getContext("2d")?.drawImage(image, 0, 0);
  } catch {
    return;
  }
  return canvasPicture(canvas, options.dataURLOptions);
};

const controlState = (
  element: Element,
  result: Attributes,
  privacy: Privacy
) => {
  if (isControl(element)) {
    if (
      isTag(element, "input") &&
      ["radio", "checkbox"].includes(element.type)
    ) {
      delete result.checked;
      if (element.checked) {
        result.checked = true;
      }
    } else {
      // An empty control counts too: its kind now decides whether later text is masked.
      const value = privacy.input(element.value, element);
      if (element.value) {
        result.value = value;
      }
    }
  }
  if (isTag(element, "option")) {
    delete result.selected;
    const select = element.closest("select");
    if (element.selected && !(select && privacy.maskedInput(select))) {
      result.selected = true;
    }
  }
  if (isTag(element, "dialog") && element.open) {
    result.rr_open_mode = element.matches(":modal") ? "modal" : "non-modal";
  }
};

const mediaState = (element: Element, result: Attributes) => {
  if (isTag(element, "video") || isTag(element, "audio")) {
    result.rr_mediaState = element.paused ? "paused" : "played";
    result.rr_mediaCurrentTime = element.currentTime;
    result.rr_mediaPlaybackRate = element.playbackRate;
    result.rr_mediaVolume = element.volume;
    if (element.muted) {
      result.rr_mediaMuted = true;
    }
    if (element.loop) {
      result.rr_mediaLoop = true;
    }
  }
};

/** Early versions send every canvas picture as an event of its own. */
const keepsPicture = ({
  canvasPictures = true,
  layout,
  recordCanvas,
}: CaptureOptions) =>
  recordCanvas && canvasPictures && layout !== "rrweb-alpha";

const pictureData = (element: Element, options: CaptureOptions) => {
  if (isTag(element, "canvas") && keepsPicture(options)) {
    return canvasPicture(
      element,
      options.dataURLOptions,
      options.canvas?.regions
    );
  }
  if (isTag(element, "img") && options.inlineImages) {
    return imageData(element, options);
  }
};

const embedded = (
  element: Element,
  result: Attributes,
  options: CaptureOptions
) => {
  const base = element.ownerDocument.baseURI;
  if (isTag(element, "link") && (options.inlineStylesheet ?? true)) {
    const text = element.sheet && sheetText(element.sheet, base);
    if (text) {
      delete result.rel;
      delete result.href;
      result._cssText = text;
    }
  }
  // Libraries such as CSS-in-JS runtimes fill empty style elements by API.
  if (
    isTag(element, "style") &&
    (options.layout === "rrweb" || !element.textContent?.trim())
  ) {
    const text = sheetText(element.sheet, base);
    if (text) {
      result._cssText = text;
    }
  }
  const picture = pictureData(element, options);
  if (picture) {
    result.rr_dataURL = picture;
  }
  if (isTag(element, "iframe") && result.src !== undefined) {
    if (!frameDocument(element)) {
      result.rr_src = result.src;
    }
    delete result.src;
  }
};

/** Describe a blocked element by its class and measured size only. */
export const blockedAttributes = (element: Element): Attributes => {
  const { width, height } = element.getBoundingClientRect();
  return {
    class: element.getAttribute("class") ?? "",
    rr_height: `${height}px`,
    rr_width: `${width}px`,
  };
};

export const readAttributes = (
  element: Element,
  privacy: Privacy,
  options: CaptureOptions
): Attributes => {
  const result: Attributes = {};
  for (const { name, value } of element.attributes) {
    const recorded = attributeValue(element, name, value, privacy);
    if (recorded !== undefined) {
      result[name] = recorded;
    }
  }
  embedded(element, result, options);
  controlState(element, result, privacy);
  mediaState(element, result);
  if (element.scrollLeft) {
    result.rr_scrollLeft = element.scrollLeft;
  }
  if (element.scrollTop) {
    result.rr_scrollTop = element.scrollTop;
  }
  return result;
};
