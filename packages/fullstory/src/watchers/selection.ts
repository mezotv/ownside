import { isElement } from "@ownside/replay/dom";

import { kinds } from "../kinds.js";
import type { Tree } from "../nodes.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { onTrusted } from "./targets.js";

type Selected = (boolean | number)[];

type Place = [node: Node, offset: number];

/** An offset between children becomes the child before it. */
const innermost = (node: Node, offset: number): Place => {
  const { childNodes, lastChild } = node;
  return lastChild && offset > 0
    ? [childNodes[offset - 1] ?? lastChild, 0]
    : [node, offset];
};

/** Move on to a node that is recorded, but not past the other end. */
const recorded = (
  [node, offset]: Place,
  end: Node,
  sibling: "nextSibling" | "previousSibling",
  tree: Tree
): Place => {
  let current = node;
  while (!tree.id(current) && current !== end) {
    const next = current[sibling] ?? current.parentNode;
    if (!next) {
      break;
    }
    current = next;
  }
  return [current, current === node && tree.id(node) ? offset : 0];
};

const isBefore = (left: Place, right: Place) =>
  left[0] === right[0]
    ? left[1] <= right[1]
    : // oxlint-disable-next-line no-bitwise -- The browser answers with a set of bits.
      (left[0].compareDocumentPosition(right[0]) & 4) !== 0;

const readPage = (selection: Selection | null, tree: Tree): Selected => {
  const {
    anchorNode,
    anchorOffset = 0,
    focusNode,
    focusOffset = 0,
    type,
  } = selection ?? {};
  if (!anchorNode || !focusNode || type === "None") {
    return [];
  }
  if (type === "Caret") {
    const id = tree.id(anchorNode);
    return id ? [id, anchorOffset] : [];
  }
  const anchor = innermost(anchorNode, anchorOffset);
  const focus = innermost(focusNode, focusOffset);
  const isForward = isBefore(anchor, focus);
  const [first, last] = isForward ? [anchor, focus] : [focus, anchor];
  const [startNode, start] = recorded(first, last[0], "nextSibling", tree);
  const [endNode, end] = recorded(last, startNode, "previousSibling", tree);
  const startId = tree.id(startNode);
  const endId = tree.id(endNode);
  return !startId || !endId || (startNode === endNode && start === end)
    ? []
    : [startId, start, endId, end, isForward];
};

type Field = HTMLInputElement | HTMLTextAreaElement;
const readField = (field: Field, tree: Tree): Selected => {
  const id = tree.id(field);
  const { selectionDirection, selectionEnd, selectionStart } = field;
  if (!id || selectionStart === null || selectionEnd === null) {
    return [];
  }
  return selectionStart === selectionEnd
    ? [id, selectionStart]
    : [id, selectionStart, id, selectionEnd, selectionDirection !== "backward"];
};

/** Record which text the visitor selected. */
export const watchSelection: CreateWatcher = (scope: Scope) => {
  const { guard, page, record, tree, view } = scope;
  let last: Selected = [];
  const report = (selected: Selected) => {
    const changed = [0, 1, 2, 3].some(
      (index) => selected[index] !== last[index]
    );
    if (changed) {
      last = selected;
      record(kinds.selection, selected);
    }
  };
  const check = () =>
    page.measure.add(() => report(readPage(view.getSelection(), tree)));
  onTrusted(scope, view, ["selectstart"], check);
  onTrusted(scope, view.document, ["selectionchange"], check);

  return {
    onAdd({ node }) {
      if (!isElement(node)) {
        return;
      }
      if (node === view.document.body) {
        check();
      }
      if (node.localName !== "input" && node.localName !== "textarea") {
        return;
      }
      // SAFETY: The names identify the two kinds of text fields.
      const field = node as Field;
      const checkField = (isFirst: boolean) =>
        page.measure.add(() =>
          guard(() => {
            const selected = readField(field, tree);
            if (!isFirst || selected.length > 2) {
              report(selected);
            }
          })
        );
      onTrusted(scope, field, ["select"], () => checkField(false));
      checkField(true);
    },
  };
};
