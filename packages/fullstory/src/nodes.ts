import { isElement, isShadowRoot, parentElement } from "@ownside/replay/dom";

import { privacyLevels } from "./blocks.js";
import type { Block, FindBlock } from "./blocks.js";
import { maskText, tagOf, targetOf } from "./scrub.js";
import type { Scrubber } from "./scrub.js";

const largestText = 16_000_000;
/** Numbers instead of the constants of `Node`, which servers do not have. */
const nodeTypes = {
  comment: 8,
  doctype: 10,
  document: 9,
  fragment: 11,
  instruction: 7,
};
const ignored = new Set([nodeTypes.comment, nodeTypes.instruction]);

export interface NodeRecord {
  /** What the rules say about this element. Other nodes have no rules. */
  block: Block | undefined;
  children: NodeRecord[];
  id: number;
  /** The element or something around it is masked. */
  masked: boolean;
  node: Node;
  parent: NodeRecord | undefined;
  shadow: NodeRecord | undefined;
  /** The children are recorded later. */
  waits: boolean;
}

export const isExcluded = (record: NodeRecord) =>
  record.block?.privacy === privacyLevels.exclude;
/** What an element hides, given its own rule and what is around it. */
const isMaskedBy = (own: number, around: boolean) =>
  own === privacyLevels.none ? around : own === privacyLevels.mask;
/** Rules about attributes can depend on the privacy of the element. */
export const privacyOf = (record: NodeRecord) =>
  targetOf(isExcluded(record), record.masked);

/** The text of a style sheet is recorded as rules. */
const isStyle = (node: Node | undefined) =>
  node !== undefined && isElement(node) && tagOf(node) === "style";

/** The text as it may leave the page. */
export const visibleText = (value: string, record: NodeRecord | undefined) => {
  if (!record || value.length > largestText || isStyle(record.node)) {
    return "";
  }
  return record.masked ? maskText(value) : value;
};

// The first record gets its place among its siblings from the caller.
const attach = (
  record: NodeRecord,
  parent: NodeRecord | undefined,
  first: NodeRecord
) => {
  if (!parent || record === first) {
    return;
  }
  if (isShadowRoot(record.node)) {
    parent.shadow = record;
  } else {
    parent.children.push(record);
  }
};

const contentOf = (record: NodeRecord): Node[] => {
  if (isExcluded(record) || record.waits) {
    return [];
  }
  const shadow = isElement(record.node) ? record.node.shadowRoot : null;
  return [...(shadow ? [shadow] : []), ...record.node.childNodes];
};

export interface TreeEvents {
  /** Whether a rule outside of the document masks it. */
  isMasked: () => boolean;
  onAdd: (record: NodeRecord) => void;
  onRemove: (record: NodeRecord) => void;
}

/** Number the nodes of a document and describe them as tokens. */
export class Tree {
  readonly #records = new WeakMap<Node, NodeRecord>();
  readonly #byId = new Map<number, NodeRecord>();
  readonly #events: TreeEvents;
  readonly #findBlock: FindBlock;
  readonly #hasConsent: () => boolean;
  readonly #scrub: Scrubber;
  /** Nodes that the watchers do not know yet. */
  #added: NodeRecord[] = [];
  #next = 1;

  constructor(
    scrub: Scrubber,
    findBlock: FindBlock,
    hasConsent: () => boolean,
    events: TreeEvents
  ) {
    this.#scrub = scrub;
    this.#findBlock = findBlock;
    this.#hasConsent = hasConsent;
    this.#events = events;
  }

  get(node: Node | null | undefined) {
    return node ? this.#records.get(node) : undefined;
  }

  byId(id: number) {
    return this.#byId.get(id);
  }

  /** The number of a node, or 0 if it is not recorded. */
  id(node: Node | null | undefined) {
    return this.get(node)?.id ?? 0;
  }

  /** The number of a node whose content is recorded, or 0. */
  openId(node: Node | null | undefined) {
    const record = this.get(node);
    return record && !isExcluded(record) ? record.id : 0;
  }

  blockOf(element: Element) {
    return this.#findBlock(element, this.#hasConsent());
  }

  /** What the rules say about a node at this moment, also before the next batch records it. */
  privacyNow(node: Node) {
    let found = privacyLevels.none;
    let element = isElement(node) ? node : parentElement(node);
    while (element) {
      const { privacy } = this.blockOf(element);
      if (privacy === privacyLevels.exclude) {
        return privacy;
      }
      found = found === privacyLevels.none ? privacy : found;
      element = parentElement(element);
    }
    return isMaskedBy(found, this.#events.isMasked())
      ? privacyLevels.mask
      : privacyLevels.none;
  }

  /** Whether the content of a node is private now, or was when it was recorded. */
  hides(node: Node) {
    const record = this.get(node);
    return (
      (record !== undefined && (record.masked || isExcluded(record))) ||
      this.privacyNow(node) !== privacyLevels.none
    );
  }

  /** Whether the rules hide more of a recorded node than when it was recorded. */
  isStricter(record: NodeRecord) {
    const { node, parent } = record;
    if (isExcluded(record)) {
      return false;
    }
    const own = isElement(node)
      ? this.blockOf(node).privacy
      : privacyLevels.none;
    const around = parent?.masked ?? this.#events.isMasked();
    return (
      own === privacyLevels.exclude ||
      (!record.masked && isMaskedBy(own, around))
    );
  }

  /** Describe a node and everything in it. Scripts and comments give no tokens. */
  add(node: Node, parent?: NodeRecord, before?: NodeRecord) {
    if (parent && (isExcluded(parent) || parent.waits)) {
      return [];
    }
    const tokens: string[] = [];
    const record = this.#describe(node, parent, tokens);
    if (record && parent) {
      const place = before ? parent.children.indexOf(before) : -1;
      parent.children.splice(
        place === -1 ? parent.children.length : place,
        0,
        record
      );
    }
    return tokens;
  }

  /** Tell the watchers about new nodes. Their events must follow the description. */
  announce() {
    const added = this.#added;
    this.#added = [];
    for (const record of added) {
      if (this.#byId.get(record.id) === record) {
        this.#events.onAdd(record);
      }
    }
  }

  addShadow(root: ShadowRoot, host: NodeRecord) {
    const tokens: string[] = [];
    if (!isExcluded(host)) {
      host.shadow = this.#describe(root, host, tokens);
    }
    return tokens;
  }

  remove(record: NodeRecord) {
    const { parent } = record;
    if (parent) {
      const place = parent.children.indexOf(record);
      if (place !== -1) {
        parent.children.splice(place, 1);
      }
      if (parent.shadow === record) {
        parent.shadow = undefined;
      }
    }
    const rest = [record];
    for (let item = rest.pop(); item; item = rest.pop()) {
      this.#byId.delete(item.id);
      this.#records.delete(item.node);
      this.#events.onRemove(item);
      for (const child of item.children) {
        rest.push(child);
      }
      if (item.shadow) {
        rest.push(item.shadow);
      }
    }
  }

  #create(node: Node, parent: NodeRecord | undefined): NodeRecord {
    const block = isElement(node) ? this.blockOf(node) : undefined;
    const own = block?.privacy ?? privacyLevels.none;
    const record = {
      block,
      children: [],
      id: this.#next,
      masked: isMaskedBy(own, parent?.masked ?? this.#events.isMasked()),
      node,
      parent,
      shadow: undefined,
      waits: (block?.defer ?? false) && own !== privacyLevels.exclude,
    };
    this.#next += 1;
    this.#records.set(node, record);
    this.#byId.set(record.id, record);
    return record;
  }

  #describe(root: Node, parent: NodeRecord | undefined, tokens: string[]) {
    let first: NodeRecord | undefined;
    // A loop instead of recursion, because pages can nest without limit.
    const rest: { node: Node | undefined; parent: NodeRecord | undefined }[] = [
      { node: root, parent },
    ];
    for (let item = rest.pop(); item; item = rest.pop()) {
      if (!item.node) {
        // The children of this parent are complete.
        tokens.push("]");
        continue;
      }
      const record = this.#open(item.node, item.parent, tokens);
      if (!record) {
        continue;
      }
      first ??= record;
      this.#added.push(record);
      attach(record, item.parent, first);
      const content = contentOf(record);
      if (content.length === 0) {
        continue;
      }
      tokens.push("[");
      rest.push({ node: undefined, parent: record });
      for (const node of content.toReversed()) {
        rest.push({ node, parent: record });
      }
    }
    return first;
  }

  /** Write the tokens of a node itself. */
  #open(node: Node, parent: NodeRecord | undefined, tokens: string[]) {
    if (ignored.has(node.nodeType)) {
      return;
    }
    if (isElement(node)) {
      return this.#openElement(node, parent, tokens);
    }
    const record = this.#create(node, parent);
    switch (node.nodeType) {
      case nodeTypes.doctype: {
        // SAFETY: The node type identifies a doctype from any realm.
        const { name, publicId, systemId } = node as DocumentType;
        for (const token of [
          "<!DOCTYPE",
          ":name",
          name,
          ":publicId",
          publicId,
          ":systemId",
          systemId,
        ]) {
          tokens.push(token);
        }
        break;
      }
      case nodeTypes.fragment: {
        tokens.push("<#shadow");
        break;
      }
      case nodeTypes.document: {
        tokens.push("<#document");
        break;
      }
      default: {
        tokens.push("<#text", visibleText(node.textContent ?? "", parent));
      }
    }
    return record;
  }

  #openElement(
    element: Element,
    parent: NodeRecord | undefined,
    tokens: string[]
  ) {
    // Drawings can hold scripts too.
    if (element.localName.toLowerCase() === "script") {
      return;
    }
    const tag = tagOf(element);
    const record = this.#create(element, parent);
    tokens.push(`<${tag.startsWith("svg:") ? tag : element.nodeName}`);
    if (isExcluded(record)) {
      tokens.push(":_fs_excluded", "true");
    } else if (record.waits) {
      tokens.push(":_fs_deferred", "true");
    }
    if (record.masked) {
      tokens.push(":_fs_masked", "true");
    }
    for (const [name, value] of this.#scrub.attributes(
      element,
      privacyOf(record)
    )) {
      tokens.push(`:${name}`, value);
    }
    return record;
  }
}
