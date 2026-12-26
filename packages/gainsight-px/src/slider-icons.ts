import type { Value } from "@ownside/core/values";

const namespace = "http://www.w3.org/2000/svg";
interface Drawing {
  isFilled?: boolean;
  path: string;
  weight?: number;
}
const chevron = "M11 6l9 9-9 9";
const arrow = "M5 15h20M17 7l8 8-8 8";
const triangle = "M10 6l12 9-12 9z";
const double = "M7 6l8 9-8 9M15 6l8 9-8 9";
const check = "M6 16l6 6L24 9";
const ringed = "M15 3a12 12 0 1 0 0 24 12 12 0 1 0 0-24";
const drawings = (paths: string[], weights: number[]): Drawing[] =>
  paths.flatMap((path) =>
    weights.map((weight) => ({
      isFilled: path.endsWith("z"),
      path,
      weight,
    }))
  );
// PX names 19 arrows and 12 check marks. These are drawings of our own.
const arrows = drawings(
  [chevron, arrow, triangle, double, `${ringed}M13 10l5 5-5 5`],
  [1, 2, 3, 4]
);
const checks = drawings(
  [check, `${ringed}M10 15l4 4 7-8`, `${check}M6 26h18`],
  [1, 2, 3, 4]
);
const draw = ({ isFilled, path, weight }: Drawing) => {
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("xmlns", namespace);
  icon.setAttribute("viewBox", "0 0 30 30");
  icon.classList.add("aptr-arrow-icon");
  const line = document.createElementNS(namespace, "path");
  line.setAttribute("d", path);
  line.setAttribute("stroke-width", String(weight ?? 2));
  line.setAttribute("stroke-linecap", "round");
  if (!isFilled) {
    line.setAttribute("fill", "none");
  }
  icon.append(line);
  return icon;
};
/** Draw an icon by its name, such as `ARROW_3` or `V_2`. */
export const sliderIcon = (name: Value) => {
  const [kind, number] = String(name ?? "").split("_");
  const list = kind === "V" ? checks : arrows;
  const [first] = list;
  const drawing = list[Number(number) - 1] ?? first;
  return draw(drawing ?? { path: chevron });
};
