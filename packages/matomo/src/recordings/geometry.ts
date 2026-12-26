const largest = (...sizes: (number | undefined)[]) =>
  Math.max(...sizes.filter((size) => size !== undefined));
/** A whole number, or NaN for a part of nothing. */
const whole = (value: number) =>
  Number.isFinite(value) ? Math.trunc(value) : Number.NaN;
const pageParts = 1000;
const elementParts = 2000;

export const windowSize = () => ({
  height: window.innerHeight,
  width: window.innerWidth,
});
export const documentHeight = () => {
  const { body, documentElement: root } = document;
  return largest(
    body.offsetHeight,
    body.scrollHeight,
    root.offsetHeight,
    root.clientHeight,
    root.scrollHeight,
    1
  );
};
const documentWidth = () => {
  const { body, documentElement: root } = document;
  return largest(
    body.offsetWidth,
    body.scrollWidth,
    root.offsetWidth,
    root.clientWidth,
    root.scrollWidth,
    1
  );
};
const scrolled = (side: "scrollLeft" | "scrollTop") =>
  document.body[side] || document.documentElement[side];

const htmlSize = (element: Element, side: "offsetHeight" | "offsetWidth") =>
  element instanceof HTMLElement ? element[side] : undefined;
export const heightOf = (element: Element) =>
  element === document.documentElement
    ? documentHeight()
    : largest(element.scrollHeight, htmlSize(element, "offsetHeight"), 0);
export const widthOf = (element: Element) =>
  element === document.documentElement
    ? documentWidth()
    : largest(element.scrollWidth, htmlSize(element, "offsetWidth"), 0);

/** How far down the page a distance is, in thousandths. */
export const shareOfPage = (distance: number) =>
  whole((pageParts * distance) / documentHeight());
/** How far down the visitor can see. */
export const lowestSeen = () =>
  shareOfPage(Math.trunc(scrolled("scrollTop")) + windowSize().height);
export const pagePosition = () => ({
  x: whole((pageParts * Math.trunc(scrolled("scrollLeft"))) / documentWidth()),
  y: shareOfPage(Math.trunc(scrolled("scrollTop"))),
});
export const elementPosition = (element: Element) => {
  const height = heightOf(element);
  const width = widthOf(element);
  return height > 0 && width > 0
    ? {
        x: whole((pageParts * element.scrollLeft) / width),
        y: whole((pageParts * element.scrollTop) / height),
      }
    : undefined;
};

const even = (value: number) => (value % 2 === 1 ? value + 1 : value);
/** Where in an element a pointer is, in even steps of a two-thousandth. */
export const pointIn = (
  element: Element,
  { pageX, pageY }: { pageX: number; pageY: number }
) => {
  const box = element.getBoundingClientRect();
  const { clientLeft, clientTop } = document.documentElement;
  const left = Math.floor(box.left) + window.scrollX - clientLeft;
  const top = Math.floor(box.top) + window.scrollY - clientTop;
  const width = largest(box.width, widthOf(element));
  const height = largest(box.height, heightOf(element));
  return {
    x: even(whole(((pageX - left) / width) * elementParts)),
    y: even(whole(((pageY - top) / height) * elementParts)),
  };
};
