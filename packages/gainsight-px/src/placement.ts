const margin = 10;
/** The whole pixels of a computed size. */
export const lengthOf = (size: string) =>
  Math.trunc(Number(size.replace("px", "")));
const pixels = (value: number) => `${value}px`;

/** Fix a box to the window. Unknown positions leave that direction alone. */
export const placeInWindow = (
  box: HTMLElement,
  horizontal: string,
  vertical: string,
  { left = 0, top = 0 } = {}
) => {
  const { style } = box;
  // The margins inside a fixed box count towards its height.
  style.position = "fixed";
  const { height, width } = window.getComputedStyle(box);
  const wide = lengthOf(width);
  const high = lengthOf(height);
  switch (horizontal.toLowerCase()) {
    case "left": {
      style.right = "";
      style.left = pixels(margin + left);
      break;
    }
    case "right": {
      style.left = pixels(window.innerWidth - wide - margin + left);
      style.right = "";
      break;
    }
    case "center": {
      style.right = "";
      style.left = `calc(50% - ${wide / 2 - left}px)`;
      break;
    }
    // no default
  }
  switch (vertical.toLowerCase()) {
    case "top": {
      style.bottom = "";
      style.top = pixels(margin + top);
      break;
    }
    case "bottom": {
      style.bottom = pixels(margin - top);
      style.top = "auto";
      break;
    }
    case "center": {
      style.bottom = "";
      style.top = `calc(50% - ${high / 2 - top}px)`;
      break;
    }
    // no default
  }
};
