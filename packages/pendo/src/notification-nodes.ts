import type { Fields } from "@ownside/core/values";

/** The dot beside an announcement that the visitor has not seen. */
export const announcementDot = (
  look: Fields,
  isReversed: boolean,
  top: number
): Fields => ({
  children: [],
  props: {
    class: "pendo-unread-announcement-mini-bubble",
    style: {
      "background-color": look["background-color"],
      "border-radius": "5px",
      "box-sizing": "content-box",
      height: "10px",
      "line-height": "0px",
      position: "absolute",
      top: `${top || 30}px`,
      width: "10px",
      "z-index": "10",
      [isReversed ? "right" : "left"]: "0px",
    },
  },
  type: "div",
});
/** The count beside a module in the list of a resource center. */
export const countNode = (
  look: Fields,
  count: number,
  isReversed: boolean
): Fields => ({
  children: [
    {
      content: String(count),
      props: {
        style: {
          color: look.color,
          "font-family": look["font-family"],
          "font-weight": look["font-weight"],
          position: "relative",
          top: "50%",
        },
      },
      type: "div",
    },
  ],
  props: {
    "aria-hidden": true,
    class: "_pendo-home-view-bubble",
    id: "pendo-home-view-bubble",
    style: {
      "background-color": look["background-color"],
      "border-radius": "20px",
      "box-sizing": "content-box",
      display: count ? "block" : "none",
      height: "26px",
      "line-height": "0px",
      "margin-top": "-14px",
      padding: "0px 10px",
      position: "absolute",
      top: "50%",
      [isReversed ? "left" : "right"]: "20px",
    },
  },
  type: "div",
});
