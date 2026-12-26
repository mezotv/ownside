export type Side = "top" | "right" | "bottom" | "left";
interface Size {
  width: number;
  height: number;
}
interface Box extends Size {
  left: number;
  top: number;
}

const opposite: Record<Side, Side> = {
  bottom: "top",
  left: "right",
  right: "left",
  top: "bottom",
};
const margin = 8;
const clamp = (value: number, limit: number) =>
  Math.max(margin, Math.min(value, limit - margin));

/** Place a box beside an anchor. Flip when the preferred side has too little room. */
export const placeBeside = (
  anchor: Box,
  box: Size,
  viewport: Size,
  preferred: Side,
  gap = 12
) => {
  const room: Record<Side, number> = {
    bottom: viewport.height - anchor.top - anchor.height - box.height - gap,
    left: anchor.left - box.width - gap,
    right: viewport.width - anchor.left - anchor.width - box.width - gap,
    top: anchor.top - box.height - gap,
  };
  const side =
    room[preferred] < 0 && room[opposite[preferred]] > room[preferred]
      ? opposite[preferred]
      : preferred;
  const centerX = anchor.left + anchor.width / 2;
  const centerY = anchor.top + anchor.height / 2;
  const vertical = side === "top" || side === "bottom";
  const before = {
    left: anchor.left - box.width - gap,
    top: anchor.top - box.height - gap,
  };
  const after = {
    left: anchor.left + anchor.width + gap,
    top: anchor.top + anchor.height + gap,
  };
  const alongX = side === "left" ? before.left : after.left;
  const alongY = side === "top" ? before.top : after.top;
  const left = clamp(
    vertical ? centerX - box.width / 2 : alongX,
    viewport.width - box.width
  );
  const top = clamp(
    vertical ? alongY : centerY - box.height / 2,
    viewport.height - box.height
  );
  return {
    arrow: vertical
      ? Math.max(16, Math.min(centerX - left, box.width - 16))
      : Math.max(16, Math.min(centerY - top, box.height - 16)),
    left,
    side,
    top,
  };
};
