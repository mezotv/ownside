import { closest, formOf } from "./dom.js";

const isSafari = () => navigator.appVersion.includes("Safari");
/** The button that submits a form, when an element is inside one. */
export const submitterOf = (target: Element | null) =>
  closest(target, (element) => {
    const type = element.getAttribute("type")?.toLowerCase();
    const isSubmitter =
      element.tagName === "INPUT"
        ? type === "submit" || type === "image"
        : element.tagName === "BUTTON" && type !== "reset" && type !== "button";
    return isSubmitter && formOf(element) !== null;
  });

const addressOf = (link: Element) => {
  if (link instanceof SVGAElement) {
    return link.href.animVal;
  }
  return link instanceof HTMLAnchorElement ? link.href : "";
};
const targetFrame = (link: Element) => {
  const own =
    link instanceof SVGAElement
      ? link.target.animVal
      : link.getAttribute("target");
  return own || document.querySelector("base")?.target || "_self";
};
/** Whether a click on a link replaces this page. */
export const leavesPage = (link: Element) => {
  const address = addressOf(link);
  const isFrameLink = ["data-turbo-frame", "data-heap-turbo"].some((name) =>
    link.hasAttribute(name)
  );
  if (!address || isFrameLink || link.hasAttribute("download")) {
    return false;
  }
  const page = location.href.split(location.hash || "#")[0] ?? "";
  const isFragment = address.startsWith("#") || address.startsWith(`${page}#`);
  const isScript = /^\s*javascript:/u.test(address);
  const isApp =
    isSafari() &&
    (/^\s*(?:mailto|tel):/u.test(address) ||
      (link.getAttribute("rel") === "ar" && /\.usdz/iu.test(address)));
  const isEditable = link instanceof HTMLElement && link.isContentEditable;
  return (
    !(isFragment || isScript || isApp || isEditable) &&
    /^_(?:parent|self|top)$/iu.test(targetFrame(link))
  );
};
