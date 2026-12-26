import { later } from "@ownside/core/client";

import { SECOND } from "../clock.js";
import { find, positionOf, setStyle, within } from "./dom.js";
import type { Rules } from "./dom.js";
import type { ShownTemplate } from "./shown-template.js";

/** How the older wheel turns. An account can change it. */
export interface WheelSettings {
  /** Seconds. */
  speed?: number;
  /** Full turns before the wheel stops. */
  tour?: number;
}

const easing = "cubic-bezier(0, .99, .44, .99)";
const eight = 8;
const four = 4;

/** The angle at which the winning slice is at the pointer. */
const angleOf = (slices: number, winner: number) => {
  if (slices === eight) {
    return (-360 / slices) * winner + 22.5;
  }
  return slices === four
    ? (-360 / slices) * winner + 540 / slices - 90
    : (-360 / slices) * (winner - 1);
};
/** Other elements come before the slices in the drawing. */
const offsetOf = (slices: number) => {
  if (slices === eight) {
    return 0;
  }
  return slices === four ? 14 : 8;
};
const turn = (angle: number): Rules => ({ transform: `rotate(${angle}deg)` });

const spinResponsive = (
  life: AbortSignal,
  wrapper: HTMLElement,
  finished: () => void
) => {
  const box = within(wrapper, "#ins-responsive-banner").at(0);
  const wheel = find(".slice-container");
  const winner = Number(box?.dataset.winnerSlice);
  const slices = Number(box?.dataset.wheelSlice);
  const layout = wheel?.closest(".ins-layout");
  const pointer = within(layout, ".ins-pointer-svg");
  const confetti = within(layout, ".ins-confetti");
  const all = within(wheel, ".ins-wheel-slice");
  if (!wheel) {
    return;
  }
  setStyle(pointer, turn(24));
  setStyle(wheel, turn(angleOf(slices, winner) - 1080));
  later(life, 2 * SECOND, () => {
    const place = offsetOf(slices) + winner - 1;
    const isWinner = (slice: Element) => positionOf(slice) === place;
    setStyle(
      all.filter((slice) => !isWinner(slice)),
      { opacity: "0.2" }
    );
    setStyle(confetti, { height: "100%", position: "absolute", width: "100%" });
    setStyle(pointer, turn(0));
    const prize = all.find((slice) => isWinner(slice))?.textContent.trim();
    for (const announcer of within(box, "#ins-win-announcer")) {
      announcer.textContent = `Congratulations! You won ${prize ?? ""} discount!`;
    }
  });
  later(life, 4 * SECOND, () => {
    setStyle(all, { opacity: "1" });
    setStyle(confetti, { height: "0", width: "0" });
    finished();
  });
};

/** Turn a wheel of fortune to the slice that the visitor won. */
export const createWheels = (
  { life, wrapper }: ShownTemplate,
  { speed = 3, tour = 7 }: WheelSettings = {}
) => ({
  get isResponsive() {
    return within(wrapper, ".slice-container").length > 0;
  },
  get isShown() {
    return (
      find("#ins-wheel-of-fortune-adaptive") !== undefined ||
      find("#ins-web-wheel-of-fortune-adaptive") !== undefined
    );
  },
  spin(finished: () => void) {
    if (this.isResponsive) {
      spinResponsive(life, wrapper, finished);
      return;
    }
    const slices = Number(
      find(".ins-slice-container")?.dataset.wheelSlice ?? Number.NaN
    );
    const winner = find(".ins-wheel-winner-slice")?.closest(".ins-wheel-slice");
    const wheel = find(".insWheelWrapper");
    if (wheel) {
      setStyle(wheel, {
        ...turn(360 * tour - (360 / slices) * positionOf(winner)),
        transition: `all ${speed}s ${easing}`,
      });
    }
    later(life, (speed + 1) * SECOND, finished);
  },
});
export type Wheels = ReturnType<typeof createWheels>;
