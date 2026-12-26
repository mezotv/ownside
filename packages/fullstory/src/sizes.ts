import { isElement } from "@ownside/replay/dom";

import { privacyLevels } from "./blocks.js";
import { kinds } from "./kinds.js";
import type { NodeRecord } from "./nodes.js";
import { afterFrame } from "./schedule.js";
import type { Scope } from "./scope.js";

interface Size {
  height: number;
  width: number;
}
const isEmpty = (size: Size | undefined) =>
  !size || (size.width === 0 && size.height === 0);
const isSame = (left: Size | undefined, right: Size) =>
  left?.width === right.width && left.height === right.height;

const styleOf = (element: Element) => {
  const view = element.ownerDocument.defaultView ?? window;
  return view.getComputedStyle(element);
};
const sizeOf = (element: Element, box?: ResizeObserverSize): Size => {
  if (box && styleOf(element).writingMode === "horizontal-tb") {
    return { height: box.blockSize, width: box.inlineSize };
  }
  const { height, width } = element.getBoundingClientRect();
  return { height, width };
};

const maximumDepth = 1000;
const isInline = (element: Element) =>
  styleOf(element).display.includes("inline");
/** Inline elements do not report their size, so watch the box around them. */
const boxAround = (element: Element) => {
  let box: Element | null = element;
  for (let depth = 0; box && depth < maximumDepth; depth += 1) {
    if (!isInline(box)) {
      return box;
    }
    box = box.parentElement;
  }
};

/** Record the size of elements whose content is hidden, and whether watched ones show. */
export class Sizes {
  readonly #scope: Scope;
  readonly #boxes: ResizeObserver;
  readonly #surroundings: ResizeObserver;
  readonly #visible: IntersectionObserver;
  readonly #inline = new WeakMap<Element, Set<NodeRecord>>();
  readonly #observed = new WeakSet<Node>();
  readonly #isInline = new WeakSet<Element>();
  readonly #known = new Map<number, Size>();
  readonly #sent = new Map<number, Size>();
  readonly #scrolled = new Map<number, Size>();
  readonly #changed = new Map<number, Size>();

  constructor(scope: Scope) {
    this.#scope = scope;
    const { IntersectionObserver, ResizeObserver } = scope.view;
    this.#boxes = new ResizeObserver((entries) => {
      this.#afterFrame(() => {
        for (const { borderBoxSize, target } of entries) {
          this.#measure(target, borderBoxSize[0]);
        }
      });
    });
    this.#surroundings = new ResizeObserver((entries) => {
      this.#afterFrame(() => {
        for (const { target } of entries) {
          for (const { node } of this.#inline.get(target) ?? []) {
            if (isElement(node)) {
              this.#measure(node);
            }
          }
        }
      });
    });
    this.#visible = new IntersectionObserver(
      (entries) => {
        for (const { intersectionRatio, target } of entries) {
          const id = scope.tree.id(target);
          if (id) {
            scope.record(kinds.intersection, [id, intersectionRatio]);
          }
        }
      },
      { threshold: [0.25, 1] }
    );
    scope.signal.addEventListener(
      "abort",
      () => {
        this.#boxes.disconnect();
        this.#surroundings.disconnect();
        this.#visible.disconnect();
      },
      { once: true }
    );
  }

  /** Watch an element if its rules ask for it. */
  onAdd(record: NodeRecord) {
    const { block, masked, node, parent } = record;
    if (block) {
      const isExcluded = block.privacy === privacyLevels.exclude;
      if (isExcluded || block.defer || block.watch) {
        this.observe(record);
      }
    } else if (masked && parent && node.nodeType === 3) {
      this.observe(parent);
    }
  }

  observe({ block, node }: NodeRecord) {
    if (!isElement(node)) {
      return;
    }
    this.#observed.add(node);
    this.#boxes.unobserve(node);
    this.#boxes.observe(node);
    if (block?.watch) {
      this.#visible.observe(node);
    }
    this.#scope.page.measure.add(() => this.#watchSurroundings(node));
  }

  observes(node: Node) {
    return this.#observed.has(node);
  }

  remove({ id, node }: NodeRecord) {
    if (isElement(node)) {
      this.#boxes.unobserve(node);
      this.#surroundings.unobserve(node);
      this.#visible.unobserve(node);
    }
    for (const sizes of [
      this.#known,
      this.#sent,
      this.#scrolled,
      this.#changed,
    ]) {
      sizes.delete(id);
    }
  }

  onChange(node: Node) {
    if (isElement(node) && this.#isInline.has(node)) {
      this.#scope.page.measure.add(() => this.#measure(node));
    }
  }

  readonly collect = () => {
    for (const [id, size] of this.#changed) {
      this.#write(id, size);
    }
    this.#changed.clear();
  };

  #afterFrame(task: () => void) {
    const { guard, signal, view } = this.#scope;
    afterFrame(view, signal, () => guard(task));
  }

  #watchSurroundings(element: Element) {
    const record = this.#scope.tree.get(element);
    const box = record && boxAround(element);
    if (!box || box === element) {
      return;
    }
    this.#isInline.add(element);
    this.#measure(element);
    const inside = this.#inline.get(box) ?? new Set();
    inside.add(record);
    this.#inline.set(box, inside);
    this.#surroundings.unobserve(box);
    this.#surroundings.observe(box);
  }

  #measure(element: Element, box?: ResizeObserverSize) {
    const id = this.#scope.tree.id(element);
    if (!id) {
      return;
    }
    const size = sizeOf(element, box);
    if (this.#known.has(id)) {
      this.#changed.set(id, size);
    } else {
      this.#write(id, size);
    }
  }

  #write(id: number, size: Size) {
    const { record, tree } = this.#scope;
    const known = tree.byId(id);
    const before = this.#known.get(id);
    if (!known || isSame(before, size) || !isElement(known.node)) {
      return;
    }
    this.#known.set(id, size);
    const shows = size.width !== 0 && size.height !== 0;
    const showed = before && before.width !== 0 && before.height !== 0;
    if (known.block?.watch && shows !== Boolean(showed)) {
      record(kinds.watchedVisible, [id, shows]);
    }
    if (isEmpty(size) && isEmpty(this.#sent.get(id))) {
      return;
    }
    record(kinds.elementSize, [id, size.width, size.height]);
    this.#sent.set(id, size);
    const { scrollHeight, scrollWidth } = known.node;
    const content = { height: scrollHeight, width: scrollWidth };
    if (!isEmpty(content) || !isEmpty(this.#scrolled.get(id))) {
      record(kinds.scrollSize, [id, scrollWidth, scrollHeight]);
      this.#scrolled.set(id, content);
    }
  }
}
