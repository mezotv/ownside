import type { Streams } from "./streams.js";

export const blankImage =
  "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
const inlineImage =
  /data:[\w+/()]+(?:;base64,[\d+/=a-z]+|,(?:%0A)?%3Csvg.*?%3C\/svg%3E)/giu;
const vectorAttributes = new Set(["d", "points", "viewbox"]);

/** Replace inline images that exceed the limits with an empty picture. */
export const limitImages = (text: string, time: number, streams: Streams) =>
  text.includes("data:")
    ? text.replaceAll(inlineImage, (image) =>
        streams.capture("inline-image", time, image.length) ? image : blankImage
      )
    : text;

/** Shorten coordinates and oversized data attributes of an element. */
export const limitAttribute = (
  name: string,
  value: string,
  time: number,
  streams: Streams
) => {
  const text = vectorAttributes.has(name.toLowerCase())
    ? value.replaceAll(/(?<kept>\.\d{5})\d+/gu, "$<kept>")
    : value;
  const isTooLong =
    name.startsWith("data-") &&
    !streams.capture("dom-data-attribute", time, text.length);
  return limitImages(isTooLong ? text.slice(0, 1000) : text, time, streams);
};
