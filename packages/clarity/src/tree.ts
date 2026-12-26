import { memberOf } from "@ownside/core/forms";

import { Privacy } from "./codes.js";
import type { PrivacyLevel } from "./codes.js";
import { mask } from "./masking.js";
import { hashSelector, selectorFor } from "./selector.js";
import type { ClaritySettings } from "./settings.js";

export type Attributes = Record<string, string | undefined>;
export interface NodeData {
  attributes?: Attributes;
  tag: string;
  value?: string;
}
export interface NodeRecord {
  active: boolean;
  /** The checksum rule that covers this node. */
  checksum: number | undefined;
  readonly children: number[];
  readonly data: NodeData;
  hash: string | undefined;
  readonly id: number;
  parent: number | undefined;
  position: number;
  previous: number | undefined;
  privacy: PrivacyLevel;
  region: number | undefined;
  selector: string;
  /** Report the box of a hidden image so the player can reserve its space. */
  sized: boolean;
}

/** Why a node is being recorded. */
export const Source = {
  Added: 1,
  Attributes: 3,
  Discover: 0,
  Removed: 2,
  Text: 4,
} as const;
export type SourceCode = (typeof Source)[keyof typeof Source];

export interface Rules {
  /** Checksum rules by node. */
  readonly checksums: WeakMap<Node, number>;
  readonly levels: WeakMap<Node, PrivacyLevel>;
  /** Parts of class names and IDs whose text stays readable. */
  readonly readable: readonly string[];
  readonly regions: { has: (node: Node) => boolean };
}

const fields = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const harmless = new Set([
  "radio",
  "checkbox",
  "range",
  "button",
  "reset",
  "submit",
]);
const secret = /password|secret|pass|social|ssn|code|hidden/u;
const personal = /address|password|contact/u;
const plainParents = new Set(["STYLE", "TITLE", "svg:style"]);

const fieldPrivacy = (
  tag: string,
  attributes: Attributes,
  inherited: PrivacyLevel
) => {
  if (tag === "INPUT" && harmless.has(attributes.type ?? "")) {
    return inherited;
  }
  const described = Object.entries(attributes)
    .filter(([name]) => name !== "class" && name !== "style")
    .map(([, value]) => (value ?? "").toLowerCase())
    .join("");
  return secret.test(described) ? Privacy.Exclude : Privacy.Text;
};

/** Editable text is a draft of the visitor, like the value of a field. */
const holdsPersonalText = (attributes: Attributes) =>
  (attributes.contenteditable ?? "false").toLowerCase() !== "false" ||
  personal.test(attributes.class ?? "");

const sameAttributes = (left: Attributes = {}, right: Attributes = {}) =>
  Object.keys({ ...left, ...right }).every((key) => left[key] === right[key]);

/** Clarity's copy of the page structure. Every recorded node has a numeric ID. */
export class Tree {
  private readonly ids: WeakMap<Node, number>;
  private readonly nodes = new Map<number, Node>();
  private readonly records = new Map<number, NodeRecord>();
  private readonly hashes = new Map<string, number>();
  private readonly rules: Rules;
  private readonly settings: ClaritySettings;
  private pending: number[] = [];
  private nextId = 1;
  constructor(
    settings: ClaritySettings,
    rules: Rules,
    ids: WeakMap<Node, number>
  ) {
    this.ids = ids;
    this.settings = settings;
    this.rules = rules;
  }
  id(node: Node | null | undefined) {
    return node ? this.ids.get(node) : undefined;
  }
  assign(node: Node) {
    const id = this.ids.get(node) ?? this.nextId;
    if (id === this.nextId) {
      this.nextId += 1;
      this.ids.set(node, id);
    }
    return id;
  }
  node(id: number) {
    return this.nodes.get(id);
  }
  has(node: Node) {
    return this.nodes.has(this.ids.get(node) ?? 0);
  }
  record(id: number | undefined) {
    return id === undefined ? undefined : this.records.get(id);
  }
  recordOf(node: Node | null | undefined) {
    return this.record(this.id(node));
  }
  /** Text of a node, masked like its recording. Text that is not recorded counts as hidden. */
  textOf(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const level = this.recordOf(node)?.privacy ?? Privacy.Text;
      return mask(node.nodeValue ?? "", "*T", level);
    }
    return Array.from(memberOf(node, "childNodes"), (child) =>
      this.textOf(child)
    ).join("");
  }
  /** Address of an image, masked like its recording. */
  addressOf(image: HTMLImageElement) {
    const level = this.recordOf(image)?.privacy ?? Privacy.TextImage;
    return mask(image.src || image.currentSrc, "src", level);
  }
  /** Text of the node that a reported selector hash names. */
  textByHash(hash: string) {
    const node = this.nodes.get(this.hashes.get(hash) ?? 0);
    return node ? this.textOf(node).slice(0, 25) : "";
  }
  takeChanges() {
    const changed = this.pending
      .map((id) => this.records.get(id))
      .filter((record) => record !== undefined);
    this.pending = [];
    return changed;
  }
  add(
    node: Node,
    parentNode: Node | null,
    data: NodeData,
    source: SourceCode
  ): NodeRecord | undefined {
    const parentId = this.id(parentNode);
    // Links have a host property too, so Clarity numbers them without a parent.
    const rooted = node.nodeType === Node.DOCUMENT_TYPE_NODE || "host" in node;
    if (parentId === undefined && !rooted) {
      return;
    }
    const id = this.assign(node);
    const parent = this.record(parentId);
    parent?.children.push(id);
    const record: NodeRecord = {
      active: true,
      checksum: this.rules.checksums.get(node) ?? parent?.checksum,
      children: [],
      data,
      hash: undefined,
      id,
      parent: parentId,
      position: 1,
      previous: this.previous(node),
      privacy: this.inherited(parent),
      region: this.rules.regions.has(node) ? id : parent?.region,
      selector: "",
      sized: false,
    };
    this.nodes.set(id, node);
    this.records.set(id, record);
    record.privacy = this.privacy(node, record, parent);
    this.locate(record);
    record.sized = data.tag === "IMG" && record.privacy === Privacy.TextImage;
    this.track(id, source, true, false);
    return record;
  }
  update(
    node: Node,
    parentNode: Node | null,
    data: NodeData,
    source: SourceCode
  ) {
    const id = this.id(node);
    const record = this.record(id);
    if (id === undefined || !record) {
      return;
    }
    const previous = this.previous(node);
    let changed = previous !== record.previous;
    record.active = true;
    record.previous = previous;
    const moved = this.move(record, node, this.id(parentNode), source);
    changed ||= moved;
    if (data.tag !== record.data.tag) {
      record.data.tag = data.tag;
      changed = true;
    }
    if (data.value !== undefined && data.value !== record.data.value) {
      record.data.value = data.value;
      changed = true;
    }
    if (
      data.attributes &&
      !sameAttributes(record.data.attributes, data.attributes)
    ) {
      record.data.attributes = data.attributes;
      changed = true;
    }
    if (changed) {
      this.tighten(node, record);
    }
    this.locate(record);
    this.track(id, source, changed, moved);
  }
  /** Apply a mask that now covers this node, also when the node itself is unchanged. */
  protect(node: Node) {
    const record = this.recordOf(node);
    if (record) {
      this.tighten(node, record);
    }
  }
  private inherited(parent: NodeRecord | undefined) {
    return (
      parent?.privacy ??
      (this.settings.content ? Privacy.Sensitive : Privacy.TextImage)
    );
  }
  /** A node can become private after it was added. It never becomes readable again. */
  private tighten(node: Node, record: NodeRecord) {
    const parent = this.record(record.parent);
    const privacy = this.inherited(parent);
    const level = this.privacy(node, { ...record, privacy }, parent);
    if (level <= record.privacy) {
      return;
    }
    record.privacy = level;
    for (const id of record.children) {
      const [child, childNode] = [this.record(id), this.node(id)];
      if (child && childNode) {
        this.tighten(childNode, child);
      }
    }
  }
  private move(
    record: NodeRecord,
    node: Node,
    parentId: number | undefined,
    source: SourceCode
  ) {
    const { id, parent: oldId, previous } = record;
    if (oldId === parentId) {
      return false;
    }
    record.parent = parentId;
    const old = this.record(oldId);
    if (parentId === undefined) {
      record.active = false;
      this.track(id, source, true, false);
      this.forget(id);
    } else {
      const parent = this.record(parentId);
      const index =
        previous === undefined
          ? 0
          : (parent?.children.indexOf(previous) ?? -1) + 1;
      parent?.children.splice(index, 0, id);
      record.region = this.rules.regions.has(node) ? id : parent?.region;
    }
    const index = old?.children.indexOf(id) ?? -1;
    if (index !== -1) {
      old?.children.splice(index, 1);
    }
    return true;
  }
  /** Called for removed frames, so their listeners can stop. */
  onForget: ((node: Node) => void) | undefined;
  private forget(id: number) {
    const node = this.nodes.get(id);
    if (node?.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }
    if (node) {
      this.onForget?.(node);
    }
    this.nodes.delete(id);
    for (const child of this.records.get(id)?.children ?? []) {
      this.forget(child);
    }
  }
  private previous(node: Node) {
    for (
      let sibling = memberOf(node, "previousSibling");
      sibling;
      sibling = memberOf(sibling, "previousSibling")
    ) {
      const id = this.id(sibling);
      if (id !== undefined) {
        return id;
      }
    }
  }
  private locate(record: NodeRecord) {
    const parent = this.record(record.parent);
    const siblings = parent?.children ?? [];
    record.position = 1;
    for (let index = siblings.indexOf(record.id) - 1; index >= 0; index -= 1) {
      const sibling = this.record(siblings[index]);
      if (sibling?.data.tag === record.data.tag) {
        record.position = sibling.position + 1;
        break;
      }
    }
    record.selector = selectorFor(
      record.data.tag,
      record.data.attributes ?? {},
      parent?.selector,
      record.position
    );
    record.hash = hashSelector(record.selector);
    if (record.hash) {
      this.hashes.set(record.hash, record.id);
    }
  }
  private track(
    id: number,
    source: SourceCode,
    changed: boolean,
    moved: boolean
  ) {
    if (this.settings.lean && this.settings.lite) {
      return;
    }
    const index = this.pending.indexOf(id);
    if (index === -1) {
      if (changed) {
        this.pending.push(id);
      }
    } else if (source === Source.Added && moved) {
      this.pending.splice(index, 1);
      this.pending.push(id);
    }
  }
  private privacy(
    node: Node,
    { data, privacy: inherited }: NodeRecord,
    parent: NodeRecord | undefined
  ): PrivacyLevel {
    const { attributes = {}, tag } = data;
    const { checksums, levels, readable } = this.rules;
    const name = tag.toUpperCase();
    if (fields.has(name)) {
      return fieldPrivacy(name, attributes, inherited);
    }
    if ("data-clarity-mask" in attributes) {
      return Privacy.TextImage;
    }
    if ("data-clarity-unmask" in attributes) {
      return Privacy.None;
    }
    const level = levels.get(node);
    if (level !== undefined) {
      return level;
    }
    if (checksums.has(node)) {
      return Privacy.Text;
    }
    if (tag === "*T") {
      const selector = parent?.selector ?? "";
      return plainParents.has(parent?.data.tag ?? "") ||
        readable.some((part) => selector.includes(part))
        ? Privacy.None
        : inherited;
    }
    if (inherited === Privacy.Sensitive) {
      return holdsPersonalText(attributes) ? Privacy.Text : inherited;
    }
    return name === "IMG" && attributes.src?.startsWith("blob:")
      ? Privacy.TextImage
      : inherited;
  }
}
