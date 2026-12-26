import type { Fields, Value } from "@ownside/core/values";

const namespace = "http://www.w3.org/2000/svg";
const draw = (
  name: string,
  attributes: Record<string, Value>,
  children: Node[] = []
) => {
  const element = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  element.append(...children);
  return element;
};

const center = 32;
/** The ten corners of a star, clockwise from the top. */
const cornersOf = (size: number) =>
  Array.from({ length: 10 }, (_, index) => {
    const radius = index % 2 === 0 ? size : size * 0.42;
    const angle = (Math.PI * index) / 5;
    const left = center + radius * Math.sin(angle);
    const top = center + 2 - radius * Math.cos(angle);
    return `${left.toFixed(1)},${top.toFixed(1)}`;
  });
const outer = cornersOf(32);
const inner = cornersOf(28);
// The inner star runs the other way round, which cuts it out of the outer one.
const outline = `M${outer.join("L")}zM${inner.toReversed().join("L")}z`;

/** A star with a filled middle and an outline that can be colored apart. */
export const drawStar = () => {
  const middle = draw("polygon", { fill: "#ffffff", points: inner.join(" ") });
  const border = draw("path", {
    d: outline,
    stroke: "#cfd8dc",
    "stroke-width": 0.5,
  });
  const parts = draw("g", { fill: "#cfd8dc", "stroke-width": 0.5 }, [
    draw("g", {}, [draw("g", { "stroke-width": 0.5 }, [middle])]),
    draw("g", {}, [draw("g", {}, [border])]),
  ]);
  const star = draw("svg", { viewBox: "0 0 64 64" }, [parts]);
  star.style.width = "40px";
  star.style.height = "40px";
  return star;
};

const cuff = "M7 13h4v10H7z";
const hand =
  "M11 14l4-8c2 0 3 2 2 4l-1 3h6c2 0 2 3 1 3 1 1 1 3-1 3 1 1 0 3-1 3 0 1-1 2-2 2h-5l-3-1";
/** A thumb that points up or down. */
export const drawThumb = (
  fields: Fields,
  name: string,
  isUp: boolean,
  label: string
) => {
  const turn = isUp ? "rotate(0)" : "rotate(180 15 15)";
  const lines = draw(
    "g",
    {
      fill: fields[`${name}BackgroundColor`],
      stroke: fields[`${name}BorderColor`],
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      strokewidth: fields[`${name}BorderWidth`],
    },
    [cuff, hand].map((path) => draw("path", { d: path, transform: turn }))
  );
  const thumb = draw(
    "svg",
    {
      "aria-label": label,
      height: 30,
      role: "button",
      viewBox: "0 0 30 30",
      width: 30,
    },
    [draw("g", { fill: "none", fillrule: "evenodd" }, [lines])]
  );
  thumb.style.width = "250px";
  thumb.style.height = "70px";
  return thumb;
};
