import { blankImage } from "./images.js";

const mostPerEvent = 8_000_000;
const mostWaiting = 10_000_000;
const inline = /data:\w+\/\w+/u;
const inlineUrl =
  /url\(\s*(?<quote>['"]?)(?<image>data:[\s\S]*?)\k<quote>\s*\)/giu;

export const isInlineImage = (value: string) => inline.test(value);

/** Limit the images that are written into the page itself, per event and in total. */
export const createImageBudget = (
  waitingBytes: () => number,
  limit: number,
  warn: (message: string) => void
) => {
  let used = 0;
  let hasWarned = false;
  const isTooLarge = (size: number) => {
    const isOver =
      waitingBytes() + size > Math.min(limit, mostWaiting) ||
      used + size > mostPerEvent;
    if (isOver && !hasWarned) {
      hasWarned = true;
      warn(
        "LogRocket: Exceeded maximum image data capture limit. Some images may not be captured."
      );
    }
    used += size;
    return isOver;
  };
  const css = (text: string) =>
    text.includes("data:")
      ? text.replaceAll(inlineUrl, (whole, _quote: string, image: string) =>
          isTooLarge(image.length) ? `url("${blankImage}")` : whole
        )
      : text;
  return {
    css,
    /** Check text that is sent in an event of its own. */
    cssAlone(text: string) {
      const before = used;
      used = 0;
      try {
        return css(text);
      } finally {
        used = before;
      }
    },
    reset() {
      used = 0;
    },
    source: (value: string) =>
      inline.test(value) && isTooLarge(value.length) ? blankImage : value,
    /** Undefined when the images have to be left out. */
    sourceSet: (value: string) =>
      inline.test(value) && isTooLarge(value.length) ? undefined : value,
  };
};
export type ImageBudget = ReturnType<typeof createImageBudget>;
