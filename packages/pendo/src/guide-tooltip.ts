import type { Area } from "./visibility.js";

export type Direction = "bottom" | "left" | "right" | "top";
type Bias = "center" | Direction;
interface Size {
  height: number;
  width: number;
}
export interface Caret extends Size {
  background: string;
  borderColor: string;
  borderWidth: number;
}
interface TooltipPlacement {
  /** The direction that the page builder chose, or `auto`. */
  asked: string;
  box: Size;
  caret: Caret;
  /** Where the target is in the window. */
  onScreen: Pick<DOMRect, "height" | "left" | "top" | "width">;
  screen: Size;
  target: Area;
}
const caretOffset = 10;
const margin = 0.02;
const directions = ["bottom", "left", "right", "top"] as const;
const directionOf = (name: string): Direction | undefined =>
  directions.find((item) => item === name);

const across = (
  asked: string,
  { onScreen, screen }: TooltipPlacement
): Bias => {
  if (asked === "left" || asked === "right") {
    return asked;
  }
  const { left } = onScreen;
  if (left > screen.width / 3 && left < (2 * screen.width) / 3) {
    return "center";
  }
  return left < screen.width / 2 ? "right" : "left";
};
const down = (asked: string, { onScreen, screen }: TooltipPlacement): Bias => {
  if (asked === "top" || asked === "bottom") {
    return asked;
  }
  const { top } = onScreen;
  if (top > screen.height / 3 && top < (2 * screen.height) / 3) {
    return "center";
  }
  return top < screen.height / 2 ? "bottom" : "top";
};
/** The side that suits where the target is in the window. */
const likelySide = (
  bias: Bias,
  { box, onScreen, screen }: TooltipPlacement
): Bias | undefined => {
  const right = onScreen.left + onScreen.width;
  if (onScreen.left < box.width && screen.width - right < box.width) {
    return "bottom";
  }
  if (onScreen.top > (2 * screen.height) / 3 || bias === "center") {
    return "top";
  }
  return onScreen.top < screen.height / 3 ? "bottom" : undefined;
};
/** Find the side of the target with room for the box. */
const freeSide = (bias: Bias, placement: TooltipPlacement): Direction => {
  const { box, onScreen, screen } = placement;
  const right = onScreen.left + onScreen.width;
  const full = {
    bottom: onScreen.top + onScreen.height + box.height > screen.height,
    left: onScreen.left - box.width < 0,
    right: right + box.width > screen.width,
    top: onScreen.top - box.height < 0,
  };
  if (full.bottom && full.left && full.right && full.top) {
    return "bottom";
  }
  let side = likelySide(bias, placement);
  if (side === "top" && full.top) {
    side = "bottom";
  }
  if (full.bottom && full.top) {
    if (bias !== "center") {
      side = bias;
    }
    if (!full.right) {
      side = "right";
    }
    if (!full.left) {
      side = "left";
    }
  }
  if ((!side || side === "bottom") && full.bottom && !full.top) {
    side = "top";
  }
  return directionOf(side ?? bias) ?? "bottom";
};
const reachOf = ({ borderWidth, width }: Caret) =>
  caretOffset + width + borderWidth;
/** Keep the box inside the window, or center it when it does not fit. */
const alongTarget = (
  bias: Bias,
  { box, caret, screen, target }: TooltipPlacement
) => {
  const most = screen.width * (1 - margin);
  const least = screen.width * margin;
  const centered = (screen.width - box.width) / 2;
  const middle = target.left + target.width / 2;
  if (bias === "right") {
    const left = Math.min(middle - reachOf(caret), screen.width - box.width);
    const extra = left + box.width - most;
    if (extra <= 0) {
      return left;
    }
    return left - extra < least ? centered : left - extra;
  }
  if (bias === "left") {
    const left = middle - box.width + reachOf(caret);
    if (left >= least) {
      return left;
    }
    return least + box.width > most ? centered : least;
  }
  const left = middle - box.width / 2;
  if (left + box.width > most) {
    return most - box.width < least ? centered : most - box.width;
  }
  if (left < least) {
    return least + box.width > most ? centered : least;
  }
  return left;
};
const besideTarget = (
  bias: Bias,
  { box, screen, target }: TooltipPlacement
) => {
  const middle = target.top + target.height / 2;
  if (bias === "bottom") {
    return Math.min(middle, Math.max(screen.height - box.height, -Infinity));
  }
  return bias === "top" ? middle - box.height : middle - box.height / 2;
};
type Styles = Record<string, string>;
interface Placed {
  caret?: Styles;
  caretBorder?: Styles;
  direction: Direction;
  isLeftOfTarget: boolean;
  left: number;
  top: number;
}
const facing: Record<Direction, Direction> = {
  bottom: "top",
  left: "right",
  right: "left",
  top: "bottom",
};
/** A caret is a box without a size, of which one colored border shows. */
const caretStyles = (
  direction: Direction,
  { background, borderWidth, height, width }: Caret,
  offset: number
) => {
  const isVertical = direction === "bottom" || direction === "top";
  const sides = isVertical ? ["left", "right"] : ["top", "bottom"];
  return {
    ...Object.fromEntries(
      sides.map((side) => [`border-${side}`, `${width}px solid transparent`])
    ),
    [`border-${direction}`]: `${height}px solid ${background}`,
    [`border-${facing[direction]}`]: "",
    [facing[direction]]: `${borderWidth - height}px`,
    [direction]: "",
    [isVertical ? "left" : "top"]: `${offset}px`,
    [isVertical ? "right" : "bottom"]: "",
  };
};
const caretBorderStyles = (
  direction: Direction,
  caret: Caret,
  offset: number
) => {
  const { borderColor, borderWidth, height, width } = caret;
  const styles = caretStyles(
    direction,
    {
      ...caret,
      background: borderColor,
      height: height + borderWidth,
      width: width + borderWidth,
    },
    offset - borderWidth
  );
  return { ...styles, [facing[direction]]: `${-height}px` };
};
/** Place a tooltip next to its target, with a caret that points at it. */
export const placeTooltip = (options: TooltipPlacement): Placed => {
  const { asked, caret, screen, target } = options;
  const box = {
    height: options.box.height,
    width: Math.min(options.box.width, screen.width),
  };
  const placement = { ...options, box };
  const horizontal = across(asked, placement);
  const vertical = down(asked, placement);
  const direction = directionOf(asked) ?? freeSide(horizontal, placement);
  const isVertical = direction === "bottom" || direction === "top";
  const hasCaret = caret.height > 0 && caret.width > 0;
  let left: number;
  let top: number;
  let offset: number;
  if (isVertical) {
    left = alongTarget(horizontal, placement);
    top =
      direction === "bottom"
        ? target.top + target.height + caret.height
        : target.top - box.height - caret.height;
    if (target.left) {
      offset = target.left + target.width / 2 - left - caret.width;
    } else if (horizontal === "left") {
      offset = box.width - caret.width - reachOf(caret);
    } else {
      offset =
        horizontal === "right"
          ? caretOffset + caret.borderWidth
          : box.width / 2 - caret.width;
    }
  } else {
    left =
      direction === "right"
        ? target.left + target.width + caret.height
        : Math.max(0, target.left - box.width) - caret.height;
    top = besideTarget(vertical, placement);
    offset = box.height / 2 - caret.width;
    if (hasCaret && vertical === "top") {
      offset = box.height - caret.width - reachOf(caret);
      top += reachOf(caret);
    } else if (hasCaret && vertical === "bottom") {
      offset = caretOffset + caret.borderWidth;
      top = Math.max(
        0,
        Math.min(top - reachOf(caret), screen.height - box.height)
      );
    }
  }
  return {
    ...(hasCaret && {
      caret: caretStyles(direction, caret, offset),
      ...(caret.borderWidth > 0 && {
        caretBorder: caretBorderStyles(direction, caret, offset),
      }),
    }),
    direction,
    isLeftOfTarget: horizontal === "left",
    left,
    top,
  };
};
