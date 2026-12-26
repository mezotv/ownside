export interface Box {
  height: number;
  left: number;
  top: number;
  width: number;
}
export type Size = Pick<Box, "height" | "width">;
export type Corner = "ne" | "nw" | "se" | "sw";

const smallestPicture = 200;
const smallestBox = 60;
const firstShare = 0.8;

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), Math.max(low, high));

/** Show the whole picture in the middle of the stage. */
export const fitPicture = (stage: Size, picture: Size): Box => {
  const scale = Math.max(
    Math.min(stage.width / picture.width, stage.height / picture.height),
    smallestPicture / picture.height
  );
  const height = picture.height * scale;
  const width = picture.width * scale;
  return {
    height,
    left: (stage.width - width) / 2,
    top: (stage.height - height) / 2,
    width,
  };
};
/** The part of the picture that is on the stage. */
export const limitsOf = (stage: Size, picture: Box) => ({
  bottom: Math.min(stage.height, picture.top + picture.height),
  left: Math.max(0, picture.left),
  right: Math.min(stage.width, picture.left + picture.width),
  top: Math.max(0, picture.top),
});
export type Limits = ReturnType<typeof limitsOf>;

/** Start with most of the picture chosen. */
export const firstBox = (stage: Size, picture: Box): Box => {
  const limits = limitsOf(stage, picture);
  const height = Math.max(
    smallestBox,
    Math.min(picture.height, limits.bottom - limits.top) * firstShare
  );
  const width = Math.max(
    smallestBox,
    Math.min(picture.width, limits.right - limits.left) * firstShare
  );
  return {
    height,
    left: picture.left + (picture.width - width) / 2,
    top: picture.top + (picture.height - height) / 2,
    width,
  };
};
export const moveBox = (
  box: Box,
  { x, y }: { x: number; y: number },
  limits: Limits
): Box => ({
  ...box,
  left: clamp(box.left + x, limits.left, limits.right - box.width),
  top: clamp(box.top + y, limits.top, limits.bottom - box.height),
});
/** Pull one corner. The opposite corner stays where it is. */
export const resizeBox = (
  { height, left, top, width }: Box,
  corner: Corner,
  { x, y }: { x: number; y: number },
  limits: Limits
): Box => {
  const right = left + width;
  const bottom = top + height;
  const nextLeft = corner.endsWith("w")
    ? clamp(left + x, limits.left, right - smallestBox)
    : left;
  const nextRight = corner.endsWith("e")
    ? clamp(right + x, left + smallestBox, limits.right)
    : right;
  const nextTop = corner.startsWith("n")
    ? clamp(top + y, limits.top, bottom - smallestBox)
    : top;
  const nextBottom = corner.startsWith("s")
    ? clamp(bottom + y, top + smallestBox, limits.bottom)
    : bottom;
  return {
    height: nextBottom - nextTop,
    left: nextLeft,
    top: nextTop,
    width: nextRight - nextLeft,
  };
};
/** Move the picture. It always covers the box. */
export const movePicture = (
  picture: Box,
  { x, y }: { x: number; y: number },
  box: Box
): Box => ({
  ...picture,
  left: clamp(picture.left + x, box.left + box.width - picture.width, box.left),
  top: clamp(picture.top + y, box.top + box.height - picture.height, box.top),
});
/** Make the picture larger or smaller around a point of the stage. */
export const zoomPicture = (
  picture: Box,
  factor: number,
  { x, y }: { x: number; y: number },
  box: Box
): Box => {
  const scale = Math.max(
    factor,
    Math.max(smallestPicture, box.height) / picture.height,
    box.width / picture.width
  );
  return movePicture(
    {
      height: picture.height * scale,
      left: x - (x - picture.left) * scale,
      top: y - (y - picture.top) * scale,
      width: picture.width * scale,
    },
    { x: 0, y: 0 },
    box
  );
};
/** Whole pixels, where 39.999999999999 counts as 40. */
const wholePixels = (value: number) => Math.floor(Number(value.toFixed(9)));
/** The chosen part in pixels of the original picture. */
export const cutOut = (box: Box, picture: Box, natural: Size): Box => {
  const scale = picture.width / natural.width;
  const left = Math.max(0, (box.left - picture.left) / scale);
  const top = Math.max(0, (box.top - picture.top) / scale);
  return {
    height: wholePixels(Math.min(box.height / scale, natural.height)),
    left: wholePixels(left),
    top: wholePixels(top),
    width: wholePixels(Math.min(box.width / scale, natural.width)),
  };
};
