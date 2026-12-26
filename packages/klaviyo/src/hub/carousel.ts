import type { Child } from "@ownside/widget/dom";

import { box, carousel, iconButton } from "./parts.js";
import type { Say } from "./texts.js";

const slack = 1;

/** Items side by side, with buttons that move them when they do not all fit. */
export const buildCarousel = (
  say: Say,
  signal: AbortSignal,
  items: Child[],
  names?: { next: string; previous: string }
) => {
  const words = names ?? {
    next: say("customerHub.carousel.next"),
    previous: say("customerHub.carousel.previous"),
  };
  const track = carousel(items);
  const move = (way: -1 | 1) => () => {
    const [item] = track.children;
    const { columnGap, direction } = getComputedStyle(track);
    // oxlint-disable-next-line unicorn/prefer-number-coercion -- The value ends with its unit.
    const gap = Number.parseFloat(columnGap) || 0;
    track.scrollBy({
      behavior: "smooth",
      left:
        ((item?.clientWidth ?? 0) + gap) * way * (direction === "rtl" ? -1 : 1),
    });
  };
  const before = iconButton("previous", words.previous, move(-1), {
    className: "k-turn",
    size: "tiny",
  });
  const after = iconButton("forward", words.next, move(1), {
    className: "k-turn",
    size: "tiny",
  });
  const controls = box("k-row k-gap-8", before, after);
  const look = () => {
    const room = track.scrollWidth - track.clientWidth;
    const place = Math.abs(track.scrollLeft);
    controls.toggleAttribute("hidden", room <= slack);
    before.disabled = place <= slack;
    after.disabled = place >= room - slack;
  };
  track.addEventListener("scroll", look, { passive: true });
  const observer = new ResizeObserver(look);
  observer.observe(track);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return { controls, track };
};
