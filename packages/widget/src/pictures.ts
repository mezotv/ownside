import { element } from "./dom.js";

/**
 * Draw pictures that can be redrawn without another request. A picture that is
 * no longer on the page is used again.
 */
export const createPictures = () => {
  const drawn = new Map<string, HTMLImageElement[]>();
  return {
    clear: () => drawn.clear(),
    draw(src: string, { alt = "", lazy = false, name = "" } = {}) {
      const nodes = drawn.get(src) ?? [];
      const spare = nodes.find((node) => !node.isConnected && !node.parentNode);
      const node =
        spare ?? element("img", { loading: lazy ? "lazy" : undefined, src });
      node.alt = alt;
      node.className = name;
      if (!spare) {
        drawn.set(src, [...nodes, node]);
      }
      return node;
    },
  };
};

export type Pictures = ReturnType<typeof createPictures>;
