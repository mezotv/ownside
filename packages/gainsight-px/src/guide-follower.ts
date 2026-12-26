import type { Spot } from "./element-placement.js";
import { placeByElement } from "./element-placement.js";
import type { StepScene } from "./guide-scene.js";
import { scrollToElement } from "./guide-scroll.js";
import { elementOf } from "./guide-search.js";
import { isShown } from "./visibility.js";

const usual = 1000;
const keyOf = (element: Element) => {
  const { bottom, left, right, top } = element.getBoundingClientRect();
  return [left, top, right, bottom].join(",");
};
export const spotOf = ({ step }: StepScene): Spot | undefined => {
  const { positionHorizontal, positionVertical } = step.fields;
  return positionHorizontal && positionVertical
    ? {
        horizontal: String(positionHorizontal),
        vertical: String(positionVertical),
      }
    : undefined;
};
export const shiftOf = ({ step }: StepScene) => ({
  left: Number(step.fields.positionLeftDelta) || 0,
  top: Number(step.fields.positionTopDelta) || 0,
});
export const isFree = ({ tools }: StepScene) =>
  !tools.host.settings.is("tooltipDynamicReposition");
export interface FollowOptions {
  onMoved?: () => void;
  onVisible: (isVisible: boolean) => void;
  signal: AbortSignal;
}
/** Keep a popup or a hotspot next to its element. */
export const followElement = (
  scene: StepScene,
  box: HTMLElement,
  { onMoved, onVisible, signal }: FollowOptions
) => {
  const { element, moves, step, tools } = scene;
  const { settings } = tools.host;
  if (!element) {
    return;
  }
  let elementPlace = keyOf(element);
  let boxPlace = keyOf(box);
  let isFirst = true;
  const check = () => {
    if (!element.isConnected) {
      moves.stop();
      return;
    }
    const found = elementOf(step, settings);
    if (!found) {
      return;
    }
    if (isFirst && step.fields.autoScroll) {
      scrollToElement(found, settings);
    }
    isFirst = false;
    const place = keyOf(found);
    const hasMoved = place !== elementPlace || keyOf(box) !== boxPlace;
    onVisible(isShown(found, true));
    if (!hasMoved) {
      boxPlace = keyOf(box);
      return;
    }
    elementPlace = place;
    const spot = spotOf(scene);
    if (spot) {
      const isPoint = step.type === "HOTSPOT";
      const options = {
        isForced: isFree(scene),
        isPoint,
        shift: shiftOf(scene),
      };
      placeByElement(box, found, spot, options, settings);
    }
    onMoved?.();
    boxPlace = keyOf(box);
  };
  const pause = Number(step.fields.repositionInterval);
  const timer = setInterval(check, pause > 0 ? pause : usual);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
};
