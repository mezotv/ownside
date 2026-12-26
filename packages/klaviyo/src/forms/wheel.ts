import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { BlockContext } from "./context.js";
import type { Block } from "./data.js";
import { idOf } from "./data.js";
import { paint, paintText, size } from "./theme.js";

const widest = 1000;
const thickest = 100;
const full = 360;
const turns = 9;
/** The winning slice stops at the pin, which points at the wheel from the right. */
const pinAngle = 90;

const readSlices = ({ data }: Block) => {
  const { duplicate, slices } = fieldsOf(data.wheelLogic);
  const list = listOf(slices)
    .map(fieldsOf)
    .map(({ childViewId, label }) => ({
      label: textOf(label) ?? "",
      viewId: idOf(childViewId),
    }));
  return duplicate === true ? [...list, ...list] : list;
};

/** The angle that brings one of the winning slices to the pin. */
const angleFor = (viewIds: readonly string[], viewId: string) => {
  const winners = viewIds
    .map((id, index) => (id === viewId ? index : undefined))
    .filter(isPresent);
  const winner = winners[Math.floor(Math.random() * winners.length)];
  if (winner === undefined) {
    return;
  }
  const share = full / viewIds.length;
  // The wheel never stops at the same point of the slice.
  const drift = (Math.random() - 0.5) * (share / 2);
  return pinAngle - (winner + 0.5) * share + turns * full + drift;
};

const at = (degrees: number, offset: number, easing: string) => ({
  easing,
  offset,
  transform: `rotate(${degrees}deg)`,
});
const turn = (wheel: HTMLElement, angle: number, signal: AbortSignal) => {
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) {
    // The result still has to show, only without the ride.
    wheel.style.transform = `rotate(${angle}deg)`;
    return;
  }
  const total = 7250;
  const animation = wheel.animate(
    [
      at(0, 0, "ease-in-out"),
      at(-8, 500 / total, "ease-in"),
      at(angle * 0.7, 3250 / total, "cubic-bezier(.2,.7,.5,1)"),
      at(angle + 4, 6250 / total, "ease-in-out"),
      at(angle, 1, "linear"),
    ],
    { duration: total, fill: "forwards" }
  );
  signal.addEventListener("abort", () => animation.cancel(), { once: true });
};

const paintSlices = (
  wheel: HTMLElement,
  block: Block,
  labels: readonly string[]
) => {
  const styles = listOf(block.data.sliceStyles).map(fieldsOf);
  const text = fieldsOf(block.data.textStyle);
  const share = full / labels.length;
  for (const [index, label] of labels.entries()) {
    const look: Fields = styles[index % styles.length] ?? {};
    const name = element("span", { class: "slice" }, label);
    paintText(name, text);
    // Labels run from the rim to the middle, so they turn with their slice.
    paint(name, {
      color: look.textColor,
      transform: `translateY(-50%) rotate(${(index + 0.5) * share - 90}deg)`,
    });
    wheel.append(name);
  }
  const probe = element("span", {});
  const colors = labels.map((_label, index) => {
    probe.style.color = "";
    paint(probe, { color: styles[index % styles.length]?.backgroundColor });
    const color = probe.style.color || "transparent";
    return `${color} ${index * share}deg ${(index + 1) * share}deg`;
  });
  wheel.style.background = `conic-gradient(${colors.join(",")})`;
};

/** Draw the wheel of fortune. The server picks the slice where it stops. */
export const buildWheel = (block: Block, { games, signal }: BlockContext) => {
  const { data, id } = block;
  const look = fieldsOf(data.wheelStyle);
  const slices = readSlices(block);
  const wheel = element("div", { class: "wheel" });
  paintSlices(
    wheel,
    block,
    slices.map(({ label }) => label)
  );
  const width = Math.min(numberOf(look.wheelSize) ?? 400, widest);
  paint(wheel, {
    "border-color": look.outlineColor,
    "border-width": size(
      Math.min(numberOf(look.outlineThickness) ?? 0, thickest)
    ),
  });
  const node = element(
    "div",
    { class: `spin ${textOf(data.classname) || "klaviyo-spintowin"}` },
    wheel,
    element("div", { class: "hub" }),
    element("div", { class: "pin" })
  );
  paint(node, {
    "--kl-hub": look.centerColor,
    "--kl-pin": look.pinColor,
    "--kl-wheel": size(width),
  });
  games.push({
    blockId: id,
    finish(viewId?: string) {
      const angle =
        viewId &&
        angleFor(
          slices.map((slice) => slice.viewId),
          viewId
        );
      if (angle) {
        turn(wheel, angle, signal);
      }
    },
  });
  return node;
};
