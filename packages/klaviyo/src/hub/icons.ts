import { drawn } from "../reviews/icons.js";

/** Lines on a square of 24 by 24. */
const lines = {
  attach: "M8 12l6-6a3.500 3.500 0 0 1 5 5l-8 8a5 5 0 0 1-7-7l8-8",
  back: "M21 12H3M11 4l-8 8 8 8",
  bag: "M5 8h14v13H5zM8.500 8a3.500 3.500 0 0 1 7 0",
  box: "M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9",
  card: "M3 6h18v12H3zM3 10h18M6 15h4",
  cart: "M3 4h3l2 11h10l2-8H7M9 20h.01M17 20h.01",
  chat: "M4 5h16v11H10l-5 4v-4H4z",
  check: "M5 13l4 4L19 7",
  checked: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8 12l3 3 5-6",
  circle: "M12 5a7 7 0 1 1 0 14a7 7 0 0 1 0-14Z",
  clock: "M12 4a8 8 0 1 1 0 16a8 8 0 0 1 0-16ZM12 8v4l3 2",
  close: "M5 5l14 14M19 5L5 19",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  coupon: "M2 14L14 2l3 3a2 2 0 0 0 3 3l2 2L10 22l-3-3a2 2 0 0 0-3-3zM9 9l6 6",
  down: "M6 9l6 6 6-6",
  edit: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  faceAwful:
    "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18ZM9 9.500h.01M15 9.500h.01M8 17a4 4 0 0 1 8 0Z",
  faceBad:
    "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18ZM9 9.500h.01M15 9.500h.01M8 16.500c2-2.500 6-2.500 8 0",
  faceFair:
    "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18ZM9 9.500h.01M15 9.500h.01M8.500 15.500h7",
  faceGood:
    "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18ZM9 9.500h.01M15 9.500h.01M8 14.500c2 2.500 6 2.500 8 0",
  faceGreat:
    "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18ZM9 9.500h.01M15 9.500h.01M8 14a4 4 0 0 0 8 0Z",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  filter: "M4 6h16M7 12h10M10 18h4",
  forward: "M8.500 4.500L16 12l-7.500 7.500",
  gift: "M4 9h16v4H4zM5 13h14v7H5zM12 9v11M12 9c-5 0-6-5-3-5s3 5 3 5s0-5 3-5s2 5-3 5",
  heart:
    "M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20Z",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  minus: "M5 12h14",
  more: "M12 4a1 1 0 1 1 0 2a1 1 0 0 1 0-2ZM12 11a1 1 0 1 1 0 2a1 1 0 0 1 0-2ZM12 18a1 1 0 1 1 0 2a1 1 0 0 1 0-2Z",
  outside: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  person: "M12 4a4 4 0 1 1 0 8a4 4 0 0 1 0-8ZM4 20c1-4 4-5 8-5s7 1 8 5",
  phone: "M7 3h10v18H7zM11 18h2",
  plane: "M3 11L21 3l-6 18-4-8zM11 13L21 3",
  plus: "M12 5v14M5 12h14",
  previous: "M15.500 4.500L8 12l7.500 7.500",
  refresh: "M19 8a8 8 0 1 0 1 5M20 4v5h-5",
  return: "M9 5L4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3",
  search: "M17 10a7 7 0 1 1-14 0a7 7 0 0 1 14 0ZM15 15l6 6",
  send: "M12 20V5M5 11l7-7 7 7",
  share:
    "M18 2.500a2.500 2.500 0 1 1 0 5a2.500 2.500 0 0 1 0-5ZM6 9.500a2.500 2.500 0 1 1 0 5a2.500 2.500 0 0 1 0-5ZM18 16.500a2.500 2.500 0 1 1 0 5a2.500 2.500 0 0 1 0-5ZM8.500 10.500l7-4M8.500 13.500l7 4",
  spark: "M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z",
  star: "M12 3l2.700 5.700 6.300.800-4.600 4.300 1.200 6.200-5.600-3-5.600 3 1.200-6.200L3 9.500l6.300-.800z",
  tag: "M4 4h8l8 8-8 8-8-8zM8 8h.01",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  truck: "M3 6h11v10H3zM14 10h4l3 3v3h-7zM7 19h.01M17 19h.01",
  up: "M6 15l6-6 6 6",
} as const;
export type IconName = keyof typeof lines;

/** A decorative drawing in the color of the text around it. */
export const drawIcon = (name: IconName, size: number, isFilled = false) => {
  const drawing = drawn(
    "svg",
    {
      "aria-hidden": "true",
      fill: isFilled ? "currentColor" : "none",
      height: size,
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": 2,
      viewBox: "0 0 24 24",
      width: size,
    },
    drawn("path", { d: lines[name] })
  );
  const node = document.createElement("span");
  node.className = "kl-hub-icon";
  node.append(drawing);
  return node;
};
