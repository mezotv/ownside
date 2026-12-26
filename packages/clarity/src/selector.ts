import { hashText } from "./hash.js";

const unstable = /load|active|fixed|visible|focus|show|collaps|animat|[0-9]/iu;
const unnamed = new Set(["*D", "*T", "LINK", "META", "STYLE", "TITLE"]);

/** Names with digits or state words change between visits. */
const isStable = (name: string) => name !== "" && !unstable.test(name);

/** Keep the part of a selector that leads to the enclosing frame or shadow root. */
const boundary = (selector: string) => {
  const start = Math.max(
    selector.lastIndexOf("*S"),
    selector.lastIndexOf("iframe:HTML")
  );
  return start === -1
    ? ""
    : selector.slice(0, selector.indexOf(">", start) + 1);
};

/** Describe a node's place in the page in the form that Clarity groups clicks by. */
export const selectorFor = (
  tag: string,
  attributes: Readonly<Record<string, string | undefined>>,
  parent: string | undefined,
  position: number
) => {
  if (unnamed.has(tag)) {
    return "";
  }
  if (tag === "HTML") {
    return "HTML";
  }
  if (parent === undefined) {
    return "";
  }
  const name = tag.replace(/^svg:/u, "");
  const { id } = attributes;
  if (id && isStable(id)) {
    return `${boundary(`${parent}>`)}#${id}`;
  }
  const classes =
    name === "BODY"
      ? ""
      : (attributes.class ?? "")
          .trim()
          .split(/\s+/u)
          .filter(isStable)
          .map((part) => `.${part}`)
          .join("");
  return `${parent}>${name}${classes}:nth-of-type(${position})`;
};

export const hashSelector = (selector: string) =>
  selector ? hashText(selector) : undefined;
