import { isElement, isFrame, isInput, isSelect } from "./form-dom.js";

const xhtml = "http://www.w3.org/1999/xhtml";
const vector = "http://www.w3.org/2000/svg";
const placeholder =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const remote = /url\(\s*(?!["']?(?:#|data:))[^)]*\)/giu;
/** The form is drawn alone, wherever it is on the page. */
const plainPlace = {
  margin: "0",
  position: "static",
  rotate: "none",
  scale: "none",
  transform: "none",
  translate: "none",
};

const cssOf = (styles: CSSStyleDeclaration) =>
  [...styles]
    .map(
      (name) =>
        `${name}:${styles.getPropertyValue(name).replaceAll(remote, "none")};`
    )
    .join("");
/** Generated content needs a rule, because it has no element of its own. */
const pseudoRules = (element: Element, className: string) =>
  ["::before", "::after"]
    .map((pseudo) => {
      const styles = getComputedStyle(element, pseudo);
      const content = styles.getPropertyValue("content");
      return content === "" || content === "none" || content === "normal"
        ? ""
        : `.${className}${pseudo}{${cssOf(styles)}content:${content}!important;}`;
    })
    .join("");

/** Copy a form with the look it has now, but without frames and remote files. */
const copyForm = (form: HTMLFormElement, height: string | undefined) => {
  const rules: string[] = [];
  let count = 0;
  const copy = (node: Element): Element => {
    const twin = document.createElementNS(
      node.namespaceURI ?? xhtml,
      node.localName
    );
    for (const { name, value } of node.attributes) {
      if (!name.startsWith("on") && !name.includes(":")) {
        twin.setAttribute(name, value);
      }
    }
    if (node.localName === "img") {
      for (const name of ["loading", "sizes", "srcset"]) {
        twin.removeAttribute(name);
      }
      twin.setAttribute("src", placeholder);
    }
    if (isInput(node)) {
      twin.toggleAttribute("checked", node.checked);
      twin.removeAttribute("value");
    }
    count += 1;
    const className = `dflt-${count}`;
    twin.setAttribute("class", className);
    twin.setAttribute("style", cssOf(getComputedStyle(node)));
    rules.push(pseudoRules(node, className));
    if (!isSelect(node)) {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          twin.append(child.textContent ?? "");
        } else if (
          isElement(child) &&
          !isFrame(child) &&
          !["noscript", "script", "style"].includes(child.localName)
        ) {
          twin.append(copy(child));
        }
      }
    }
    return twin;
  };
  const twin = copy(form);
  const overrides = Object.entries(
    height ? { ...plainPlace, height } : plainPlace
  ).map(([name, value]) => `${name}:${value};`);
  twin.setAttribute(
    "style",
    `${twin.getAttribute("style") ?? ""}${overrides.join("")}`
  );
  const sheet = document.createElementNS(xhtml, "style");
  sheet.textContent = rules.join("");
  twin.append(sheet);
  return twin;
};

export interface DrawnSize {
  height: number;
  /** The form's own height, if only its beginning is drawn. */
  ownHeight: string | undefined;
  ratio: number;
  width: number;
}
/** Draw a form through an SVG image, which browsers render without its scripts. */
export const drawForm = async (
  form: HTMLFormElement,
  { height, ownHeight, ratio, width }: DrawnSize
) => {
  const outer = document.createElementNS(vector, "svg");
  outer.setAttribute("width", String(width));
  outer.setAttribute("height", String(height));
  outer.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const inner = document.createElementNS(vector, "foreignObject");
  inner.setAttribute("width", "100%");
  inner.setAttribute("height", "100%");
  inner.append(copyForm(form, ownHeight));
  outer.append(inner);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(outer))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
};
