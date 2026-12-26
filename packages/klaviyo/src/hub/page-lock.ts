let holds = 0;
let before = "";

/** Keep the page still behind a window. It moves again when the last window lets go. */
export const lockPage = () => {
  const { style } = document.body;
  if (holds === 0) {
    before = style.getPropertyValue("overflow");
    style.setProperty("overflow", "hidden");
  }
  holds += 1;
  let isHeld = true;
  return () => {
    if (!isHeld) {
      return;
    }
    isHeld = false;
    holds -= 1;
    if (holds > 0) {
      return;
    }
    if (before) {
      style.setProperty("overflow", before);
    } else {
      style.removeProperty("overflow");
      if (style.length === 0) {
        document.body.removeAttribute("style");
      }
    }
  };
};
