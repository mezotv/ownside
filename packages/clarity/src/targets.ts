import { memberOf } from "@ownside/core/forms";

import { Privacy } from "./codes.js";
import type { PrivacyLevel } from "./codes.js";
import type { Checksums } from "./encode.js";
import type { Activity } from "./layout.js";
import { frameOf, isBox, isDocument, isElement } from "./nodes.js";
import type { Regions } from "./regions.js";
import type { Tree } from "./tree.js";

export interface Described {
  hash: string;
  id: number;
  privacy: PrivacyLevel;
}
const unknownNode: Described = { hash: "", id: 0, privacy: Privacy.Text };

const offsetOf = (element: HTMLElement) => {
  let [x, y] = [0, 0];
  let current: Element | null = element;
  while (current && isBox(current) && current.offsetParent) {
    x += current.offsetLeft;
    y += current.offsetTop;
    current = current.offsetParent;
  }
  return { x, y };
};
/** Where a document starts on the page. Documents in frames are offset. */
export const documentOffset = (root: Document | ShadowRoot | null) => {
  const frame = root && isDocument(root) ? frameOf(root) : undefined;
  return frame && offsetOf(frame);
};

/** Convert pointer coordinates to the page that contains the frame. */
export const pagePoint = (
  event: { pageX: number; pageY: number },
  root: Document | ShadowRoot
) => {
  const offset = documentOffset(root) ?? { x: 0, y: 0 };
  return {
    x: Math.round(event.pageX) + Math.round(offset.x),
    y: Math.round(event.pageY) + Math.round(offset.y),
  };
};

export const createTargets = (
  activity: Activity,
  tree: Tree,
  regions: Regions,
  checksums: Checksums
) => ({
  /** Look up a node when its event is sent, because recording may lag behind. */
  describe(node: Node | null, kind: number, value?: string): Described {
    const record = tree.recordOf(node);
    if (!record) {
      return unknownNode;
    }
    const region = record.region && tree.node(record.region);
    if (region) {
      regions.interact(region, kind);
    }
    checksums(record.checksum, record.id, value || record.data.value);
    const { hash, id, privacy } = record;
    return { hash: `.${hash ?? ""}`, id, privacy };
  },
  isRecorded: (node: Node) => tree.recordOf(node) !== undefined,
  /** The node that received an event, also inside open shadow roots. */
  of(event: Event): Node {
    activity.attend();
    const [first] = event.composed ? event.composedPath() : [];
    // SAFETY: Interaction events are only dispatched to nodes in a document.
    const node = (first ?? event.target) as Node;
    return isDocument(node) ? node.documentElement : node;
  },
  /**
   * The strictest level among texts. A text that was just added has no record yet and gets the
   * level of its parent. Without that either, it counts as hidden.
   */
  strictest(texts: readonly Node[], level: PrivacyLevel) {
    let strictest = level;
    for (const text of texts) {
      const record =
        tree.recordOf(text) ?? tree.recordOf(memberOf(text, "parentNode"));
      const { privacy } = record ?? unknownNode;
      strictest = privacy > strictest ? privacy : strictest;
    }
    return strictest;
  },
});
export type Targets = ReturnType<typeof createTargets>;

// SVG elements have an object instead of a class name.
const lowerText = (text: string) =>
  text === String(text) ? text.toLowerCase() : "";
export const classOf = (node: Node) =>
  isElement(node) ? lowerText(memberOf(node, "className")) : "";
/** The ID of an element, also for a form with a field named `id`. */
export const idOf = (element: Element) => lowerText(memberOf(element, "id"));
