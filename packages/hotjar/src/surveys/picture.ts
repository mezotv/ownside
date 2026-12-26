import type { Privacy, AttributeValue, HiddenMedia } from "../privacy.js";
import { describeHiddenRules } from "../rules.js";
import { createSheets, createTree } from "../tree.js";
import type { NodeRecord } from "../tree.js";

const drawHidden = (
  element: Element,
  { meta, style }: HiddenMedia,
  images: string
) => {
  const { height, width } = meta.style;
  element.setAttribute("src", `${images}/transparent.png`);
  element.setAttribute(
    "style",
    [
      style,
      `background: url("${images}/suppressed.png") repeat !important`,
      width && `width: ${width}`,
      height && `height: ${height}`,
    ]
      .filter(Boolean)
      .join(";")
  );
};
const isHiddenMedia = (value: AttributeValue): value is HiddenMedia =>
  value instanceof Object;

/** Build the page again from its masked description. Nothing in the copy loads or runs. */
const rebuild = (records: readonly NodeRecord[], images: string) => {
  const page = document.implementation.createHTMLDocument("");
  page.replaceChildren();
  const fill = (element: Element, record: NodeRecord) => {
    for (const [name, value] of Object.entries(record.attributes ?? {})) {
      if (isHiddenMedia(value)) {
        drawHidden(element, value, images);
      } else {
        try {
          element.setAttribute(name, value ?? "");
        } catch {
          // The parser accepts names that this method rejects.
        }
      }
    }
  };
  const build = (
    record: NodeRecord,
    parent: Document | Element,
    shadow?: DocumentFragment
  ) => {
    const target = shadow && record.isInShadowRoot ? shadow : parent;
    if (record.nodeType === Node.DOCUMENT_TYPE_NODE) {
      target.append(
        page.implementation.createDocumentType(
          record.name ?? "html",
          record.publicId ?? "",
          record.systemId ?? ""
        )
      );
    } else if (record.nodeType === Node.TEXT_NODE) {
      target.append(page.createTextNode(record.textContent ?? ""));
    } else if (record.nodeType === Node.COMMENT_NODE) {
      target.append(page.createComment(record.textContent ?? ""));
    } else if (record.tagName) {
      const element = page.createElement(record.tagName);
      let content: DocumentFragment | undefined;
      if (record.hasShadowRoot) {
        const template = page.createElement("template");
        template.setAttribute("shadowrootmode", "open");
        element.append(template);
        ({ content } = template);
        for (const { rules } of record.adoptedStyleSheetsRules ?? []) {
          const style = page.createElement("style");
          style.textContent = rules.join(" ");
          content.append(style);
        }
      }
      fill(element, record);
      target.append(element);
      for (const child of record.childNodes ?? []) {
        build(child, element, content);
      }
    }
  };
  for (const record of records) {
    build(record, page);
  }
  return page;
};

/** Write rules that scripts inserted into the style elements that hold them. */
const writeRules = (page: Document) => {
  const texts = new Map<Element, string>();
  for (const { parentSelector, rule } of describeHiddenRules()) {
    const [position = "", ...selector] = (parentSelector ?? "").split(":");
    const owner = page.querySelectorAll(selector.join(":"))[Number(position)];
    if (owner) {
      texts.set(owner, `${texts.get(owner) ?? ""}\n${rule}`);
    }
  }
  for (const [owner, text] of texts) {
    owner.textContent = text;
  }
  return texts.size > 0;
};
const firstSource = (sources: string) => {
  const [address = ""] = sources.trim().split(/,?\s/u);
  return address.startsWith("http")
    ? address
    : `${document.querySelector("base")?.href ?? location.origin}${address}`;
};

/** Describe the page as HTML, masked like a recording and without the survey itself. */
export const takePicture = (
  privacy: Privacy,
  insightsHost: string,
  omitted: string
) => {
  const { children, docType } = createTree(
    privacy,
    createSheets(),
    new WeakMap()
  ).snapshot(document);
  const page = rebuild(children, `https://${insightsHost}/static/app/img`);
  const unwanted = ["script", "head iframe", omitted];
  if (writeRules(page)) {
    unwanted.push('link[href*="blob:"]');
  }
  for (const node of page.querySelectorAll(unwanted.join(","))) {
    node.remove();
  }
  for (const image of page.querySelectorAll("img[srcset]")) {
    if (!image.getAttribute("src")) {
      image.setAttribute(
        "src",
        firstSource(image.getAttribute("srcset") ?? "")
      );
    }
  }
  for (const node of page.querySelectorAll("img[srcset],source[srcset]")) {
    node.removeAttribute("srcset");
  }
  return `${docType}${page.documentElement.outerHTML}`;
};
