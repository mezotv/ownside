import { isCode } from "./privacy.js";
import type { AttributeValue, Privacy } from "./privacy.js";

export interface SheetRecord {
  id: number;
  rules: string[];
}
export interface NodeRecord {
  nodeType?: number;
  id: number;
  name?: string;
  publicId?: string;
  systemId?: string;
  hasShadowRoot?: true;
  isSyntheticShadow?: false;
  adoptedStyleSheetsRules?: SheetRecord[];
  textContent?: string;
  tagName?: string;
  attributes?: Record<string, AttributeValue>;
  namespaceURI?: string | null;
  childNodes?: NodeRecord[];
  isInShadowRoot?: true;
  previousSibling?: NodeRecord;
  parentNode?: NodeRecord;
}
export interface PageContent {
  docType: string;
  rootId: number;
  children: NodeRecord[];
  isIframe: boolean;
  adoptedStyleSheetsRules: SheetRecord[] | null;
}

const pageNamespace = "http://www.w3.org/1999/xhtml";

const describeDoctype = ({ doctype }: Document) => {
  if (!doctype) {
    return "";
  }
  const { name, publicId, systemId } = doctype;
  const visible = publicId ? ` PUBLIC "${publicId}"` : "";
  const system = !publicId && systemId ? " SYSTEM" : "";
  const address = systemId ? ` "${systemId}"` : "";
  return `<!DOCTYPE ${name || "html"}${visible}${system}${address}>\n`;
};

/** Number constructed stylesheets, and remember which element or document uses each. */
export const createSheets = () => {
  const known = new WeakMap<CSSStyleSheet, { id: number; owner: Node }>();
  let last = 0;
  const describe = (sheet: CSSStyleSheet, owner: Node, renew: boolean) => {
    let entry = known.get(sheet);
    if (!entry || renew) {
      last += 1;
      entry = { id: last, owner };
      known.set(sheet, entry);
    }
    return {
      id: entry.id,
      rules: Array.from(sheet.cssRules, (rule) => rule.cssText),
    };
  };
  return {
    describe: (sheets: readonly CSSStyleSheet[], owner: Node, renew = false) =>
      sheets.map((sheet) => describe(sheet, owner, renew)),
    find: (sheet: CSSStyleSheet) => known.get(sheet),
  };
};
export type Sheets = ReturnType<typeof createSheets>;

export interface SerializeOptions {
  /** Include all descendants. */
  deep?: boolean;
  /** Describe the node even if the server already knows its ID. */
  full?: boolean;
  hidden?: boolean;
}

/** Turn nodes into the records that Hotjar replays. */
export const createTree = (
  privacy: Privacy,
  sheets: Sheets,
  /** Pages cannot read a closed shadow root again, so the caller keeps them. */
  closedRoots: WeakMap<Element, ShadowRoot>
) => {
  const ids = new WeakMap<Node, number>();
  let nextId = 1;
  let placeholder = -100;
  let onElement: ((element: Element) => void) | undefined;

  const remember = (node: Node) => {
    const id = nextId;
    nextId += 1;
    ids.set(node, id);
    return id;
  };
  const shadowOf = (node: Node) =>
    node instanceof Element
      ? (node.shadowRoot ?? closedRoots.get(node))
      : undefined;

  const describeElement = (
    element: Element,
    record: NodeRecord,
    inherited: boolean
  ) => {
    const { hidden, values } = privacy.attributes(element, inherited);
    const shadow = shadowOf(element);
    if (shadow) {
      record.hasShadowRoot = true;
      record.isSyntheticShadow = false;
      if (shadow.adoptedStyleSheets.length > 0) {
        record.adoptedStyleSheetsRules = sheets.describe(
          shadow.adoptedStyleSheets,
          element,
          true
        );
      }
    }
    record.tagName = element.tagName;
    record.attributes = values;
    if (
      element instanceof HTMLImageElement &&
      element.currentSrc &&
      !values["data-hj-suppressed"]
    ) {
      values.src = element.currentSrc;
    }
    if (element.namespaceURI !== pageNamespace) {
      record.namespaceURI = element.namespaceURI;
    }
    return hidden;
  };

  const serialize = (
    node: Node,
    { deep = false, full = false, hidden = false }: SerializeOptions = {}
  ): NodeRecord => {
    const known = ids.get(node);
    if (known !== undefined && !full) {
      return { id: known };
    }
    const record: NodeRecord = {
      id: known ?? remember(node),
      nodeType: node.nodeType,
    };
    if (node instanceof DocumentType) {
      record.name = node.name || "html";
      record.publicId = node.publicId;
      record.systemId = node.systemId;
    } else if (node instanceof Text || node instanceof Comment) {
      record.textContent = privacy.text(node, hidden);
    } else if (node instanceof Element) {
      const inherited = describeElement(node, record, hidden);
      onElement?.(node);
      if (isCode(node)) {
        record.childNodes = [
          { id: placeholder, nodeType: Node.TEXT_NODE, textContent: "" },
        ];
        placeholder -= 1;
      } else if (deep) {
        const options = { deep, full, hidden: inherited };
        record.childNodes = [
          ...Array.from(
            shadowOf(node)?.childNodes ?? [],
            (child): NodeRecord => ({
              ...serialize(child, options),
              isInShadowRoot: true,
            })
          ),
          ...Array.from(node.childNodes, (child) => serialize(child, options)),
        ];
      }
    }
    return record;
  };

  return {
    forget(node: Node) {
      ids.delete(node);
    },
    id: (node: Node) => ids.get(node),
    /** Receive each element that becomes part of the copy. */
    onElement(listener: (element: Element) => void) {
      onElement = listener;
    },
    serialize,
    snapshot(page: Document): PageContent {
      const rootId = serialize(page).id;
      return {
        adoptedStyleSheetsRules:
          page.adoptedStyleSheets.length > 0
            ? sheets.describe(page.adoptedStyleSheets, page)
            : null,
        children: Array.from(page.childNodes, (child) =>
          serialize(child, { deep: true, full: true })
        ),
        docType: describeDoctype(page),
        isIframe: window.self !== window.top,
        rootId,
      };
    },
  };
};
export type Tree = ReturnType<typeof createTree>;
