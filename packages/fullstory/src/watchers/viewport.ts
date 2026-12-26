import { later } from "@ownside/core/client";
import { isDocument, isElement, isShadowRoot } from "@ownside/replay/dom";

import { kinds } from "../kinds.js";
import type { isExcluded } from "../nodes.js";
import type { Scope } from "../scope.js";
import { layoutSize } from "../view.js";
import type { View } from "../view.js";
import { onTrusted } from "./targets.js";

const sampleDelay = 50;

/** Numbers that are recorded when one of them changes. */
class Changing {
  #last: string | undefined;

  set(values: number[]) {
    const text = values.join(",");
    const changed = text !== this.#last;
    this.#last = text;
    return changed;
  }
}

const documentSize = ({ document }: View, root: Element) => {
  const { height, width } = document.documentElement.getBoundingClientRect();
  const { scrollHeight = 0, scrollWidth = 0 } = document.body ?? {};
  return [
    Math.max(width, root.scrollWidth, scrollWidth),
    Math.max(height, root.scrollHeight, scrollHeight),
  ];
};

/** Record how large the page is, which part of it shows, and how elements scroll. */
export const watchViewport = (scope: Scope) => {
  const { collect, page, record, signal, sizes, tree, view } = scope;
  const content = new Changing();
  const position = new Changing();
  const offset = new Changing();
  const layout = new Changing();
  const visible = new Changing();
  const planned = new Set<Node | "resize" | "scroll">();

  const check = () => {
    const { body, documentElement, scrollingElement } = view.document;
    const root = scrollingElement ?? body ?? documentElement;
    const id = tree.id(root);
    const { visualViewport } = view;
    // The window has no size anymore once its frame is gone.
    if (!id || !visualViewport || signal.aborted) {
      return;
    }
    const size = documentSize(view, root);
    if (content.set(size)) {
      record(kinds.documentSize, size);
    }
    const { height, offsetLeft, offsetTop, pageLeft, pageTop, width } =
      visualViewport;
    const scrolled = [pageLeft - offsetLeft, pageTop - offsetTop];
    if (position.set(scrolled)) {
      record(kinds.scroll, [id, ...scrolled]);
    }
    if (offset.set([offsetLeft, offsetTop])) {
      record(kinds.visualOffset, [id, offsetLeft, offsetTop]);
    }
    const { height: innerHeight, width: innerWidth } = layoutSize(view);
    const hasBars =
      view.innerWidth !== innerWidth || view.innerHeight !== innerHeight;
    const outside = hasBars ? [view.innerWidth, view.innerHeight] : [];
    if (layout.set([innerWidth, innerHeight, ...outside])) {
      record(kinds.size, [innerWidth, innerHeight, ...outside]);
    }
    if (visible.set([width, height])) {
      record(kinds.viewport, [width, height]);
    }
  };
  const checkSoon = () => page.measure.add(check);

  const readScroll = (node: Node) => {
    const id = tree.id(node);
    if (!id || !isElement(node)) {
      return;
    }
    record(kinds.scrollSize, [id, node.scrollWidth, node.scrollHeight]);
    record(kinds.scroll, [id, node.scrollLeft, node.scrollTop]);
    page.idle.add(() => {
      const known = tree.get(node);
      if (known && !sizes.observes(node)) {
        sizes.observe(known);
      }
    });
  };
  /** Scrolling fires many events. One sample of them is enough. */
  const sample = (key: Node | "resize" | "scroll", read: () => void) => {
    if (planned.has(key)) {
      return;
    }
    planned.add(key);
    later(signal, sampleDelay, () => {
      page.measure.add(() => {
        planned.delete(key);
        read();
      });
    });
  };
  const onScroll = ({ bubbles, target }: Event) => {
    if (bubbles) {
      sample("scroll", check);
    } else if (target && "nodeType" in target) {
      // SAFETY: Only nodes have this property.
      const node = target as Node;
      if (tree.id(node)) {
        sample(node, () => readScroll(node));
      }
    }
  };

  onTrusted(scope, view, ["scroll"], onScroll);
  onTrusted(scope, view, ["touchend", "touchmove", "touchstart"], () =>
    sample("scroll", check)
  );
  onTrusted(scope, view, ["resize"], () => sample("resize", check));
  if (view.visualViewport) {
    onTrusted(scope, view.visualViewport, ["scroll"], () =>
      sample("scroll", check)
    );
    onTrusted(scope, view.visualViewport, ["resize"], () =>
      sample("resize", check)
    );
  }
  collect(checkSoon);

  return {
    checkSoon,
    onAdd(record_: Parameters<typeof isExcluded>[0]) {
      const { node } = record_;
      if (isShadowRoot(node)) {
        onTrusted(scope, node, ["scroll"], onScroll);
      } else if (isElement(node) && !isDocument(node)) {
        if (node === view.document.body) {
          checkSoon();
        }
        page.measure.add(() => {
          if (node.scrollLeft !== 0 || node.scrollTop !== 0) {
            sample(node, () => readScroll(node));
          }
        });
      }
    },
  };
};
export type Viewport = ReturnType<typeof watchViewport>;
