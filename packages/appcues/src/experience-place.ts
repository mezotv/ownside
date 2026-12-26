export type Side = "bottom" | "left" | "right" | "top";
type Alignment = "end" | "start" | undefined;
interface Area {
  height: number;
  width: number;
  x: number;
  y: number;
}
interface Overflow {
  bottom: number;
  left: number;
  right: number;
  top: number;
}
export interface PlaceOptions {
  arrow:
    | { height: number; padding: number; room: Area; width: number }
    | undefined;
  /** Keep the arrow away from the round corners of the box. */
  clearance: ((side: Side, length: number) => number | undefined) | undefined;
  /** The part of the window in which the box can be seen. */
  clip: Area;
  /** Undefined picks the side with the most room. */
  placement: { alignment: Alignment; side: Side } | undefined;
  offset: (side: Side, alignment: Alignment) => { along: number; away: number };
  rightToLeft: boolean;
}
export interface Placed {
  arrow: { x?: number; y?: number };
  name: string;
  x: number;
  y: number;
}

const sides: Side[] = ["top", "right", "bottom", "left"];
const isVertical = (side: Side) => side === "bottom" || side === "top";
const clamp = (low: number, value: number, high: number) =>
  Math.max(low, Math.min(value, high));

const start = (
  target: Area,
  box: Area,
  side: Side,
  alignment: Alignment,
  rightToLeft: boolean
) => {
  const middleX = target.x + target.width / 2 - box.width / 2;
  const middleY = target.y + target.height / 2 - box.height / 2;
  const point = {
    x: isVertical(side) ? middleX : target.x + target.width,
    y: isVertical(side) ? target.y + target.height : middleY,
  };
  if (side === "top") {
    point.y = target.y - box.height;
  }
  if (side === "left") {
    point.x = target.x - box.width;
  }
  if (!alignment) {
    return point;
  }
  const shift = isVertical(side)
    ? target.width / 2 - box.width / 2
    : target.height / 2 - box.height / 2;
  const sign =
    (alignment === "start" ? -1 : 1) *
    (rightToLeft && isVertical(side) ? -1 : 1);
  if (isVertical(side)) {
    point.x += sign * shift;
  } else {
    point.y += sign * shift;
  }
  return point;
};
const overflowOf = (box: Area, clip: Area): Overflow => ({
  bottom: box.y + box.height - clip.y - clip.height,
  left: clip.x - box.x,
  right: box.x + box.width - clip.x - clip.width,
  top: clip.y - box.y,
});

interface ArrowPlace {
  corner: number;
  /** How far the box moves so that the arrow still points at the target. */
  excess: number;
  value: number;
}
/** Work out where a box goes beside its target. All measures are in the window. */
export const placeBox = (
  target: Area,
  size: { height: number; width: number },
  options: PlaceOptions
): Placed => {
  const { arrow, clearance, clip, offset, placement, rightToLeft } = options;
  const attempt = (side: Side, alignment?: Alignment) => {
    const box = { ...size, x: 0, y: 0 };
    Object.assign(box, start(target, box, side, alignment, rightToLeft));
    const { along, away } = offset(side, alignment);
    const outward = side === "left" || side === "top" ? -away : away;
    const across = rightToLeft && isVertical(side) ? -along : along;
    box.x += isVertical(side) ? across : outward;
    box.y += isVertical(side) ? outward : along;
    if (!placement) {
      const over = overflowOf(box, clip);
      if (isVertical(side)) {
        box.x = clamp(box.x + over.left, box.x, box.x - over.right);
      } else {
        box.y = clamp(box.y + over.top, box.y, box.y - over.bottom);
      }
    }
    return box;
  };
  let side = placement?.side ?? "top";
  if (!placement) {
    const choices = sides.map((name) => {
      const over = overflowOf(attempt(name), clip);
      const others: Side[] = isVertical(name)
        ? ["left", "right"]
        : ["top", "bottom"];
      return {
        fits: [name, ...others].every((edge) => over[edge] <= 0),
        name,
        over: over[name],
      };
    });
    const sorted = choices.toSorted((one, two) => one.over - two.over);
    side = (sorted.find(({ fits }) => fits) ?? sorted[0])?.name ?? side;
  }
  const alignment = placement?.alignment;
  const box = attempt(side, alignment);
  const vertical = isVertical(side);
  const axis = vertical ? "x" : "y";
  const length = vertical ? "width" : "height";
  const gap = placement ? undefined : clearance?.(side, box[length]);
  if (gap !== undefined) {
    box[axis] = Math.min(
      Math.max(box[axis], target[axis] - box[length] + gap),
      target[axis] + target[length] - gap
    );
  }
  const place = (): ArrowPlace => {
    if (!arrow) {
      return { corner: 0, excess: 0, value: 0 };
    }
    const room = arrow.room[length] || size[length];
    const own = arrow[length];
    // Half of the distance that the box is moved away from the target's middle.
    const shift =
      (target[length] + target[axis] - box[axis] - size[length]) / 2 -
      (box[axis] - target[axis]) / 2;
    const low = Math.min(arrow.padding, room / 2 - own / 2 - 1);
    const high = room - own - low;
    const centre = room / 2 - own / 2 + shift;
    const value = clamp(low, centre, high);
    const isLoose =
      alignment !== undefined &&
      centre !== value &&
      target[length] / 2 - low - own / 2 < 0;
    const excess = centre < low ? centre - low : centre - high;
    return { corner: low, excess: isLoose ? excess : 0, value };
  };
  let arrowAt = place();
  if (arrowAt.excess !== 0) {
    box[axis] += arrowAt.excess;
    arrowAt = place();
  }
  return {
    arrow: arrow ? { [axis]: arrowAt.value } : {},
    name: alignment ? `${side}-${alignment}` : side,
    x: box.x,
    y: box.y,
  };
};
