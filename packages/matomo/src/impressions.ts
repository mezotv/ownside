import {
  acceptsInteraction,
  ignoresInteraction,
  impressionParameters,
  interactionParameters,
  parentContent,
  readBlock,
  targetOf,
} from "./content-blocks.js";
import type { ContentBlock } from "./content-blocks.js";
import type { Page } from "./page.js";
import { wasSeen } from "./visibility.js";

interface ImpressionActions {
  build: (parameters: string, plugin: string) => string;
  /** The click also counts as a download or a link to another site. */
  isTrackedLink: (target: Element) => boolean;
  trackClick: (clicked: Element) => void;
}

/** Content impressions that a page view has reported, and clicks on them. */
export class Impressions {
  readonly #actions: ImpressionActions;
  readonly #page: Page;
  readonly #tracked = new Set<string>();

  constructor(page: Page, actions: ImpressionActions) {
    this.#page = page;
    this.#actions = actions;
  }

  reset() {
    this.#tracked.clear();
  }

  #watch(node: Element) {
    const target = targetOf(node);
    if (this.#page.clickTargets.has(target)) {
      return;
    }
    this.#page.clickTargets.add(target);
    this.#page.listen(target, "click", ({ target: source }) => {
      const block = parentContent(target);
      const clicked = source instanceof Element ? source : target;
      if (!block || !acceptsInteraction(block, clicked)) {
        return;
      }
      const link = targetOf(block);
      if (!ignoresInteraction(link) && !this.#actions.isTrackedLink(link)) {
        this.#actions.trackClick(clicked);
      }
    });
  }

  #isNew(block: ContentBlock) {
    const key = JSON.stringify([block.name, block.piece, block.target]);
    if (this.#tracked.has(key)) {
      return false;
    }
    this.#tracked.add(key);
    return true;
  }

  /** Requests for content that this page view has not reported yet. */
  requests(nodes: Element[], onlyVisible = false) {
    const found = onlyVisible ? nodes.filter((node) => wasSeen(node)) : nodes;
    const blocks = found
      .map((node) => readBlock(node))
      .filter((block) => this.#isNew(block));
    if (blocks.length > 0) {
      for (const node of found) {
        this.#watch(node);
      }
    }
    return blocks
      .map((block) =>
        this.#actions.build(impressionParameters(block), "contentImpressions")
      )
      .filter(Boolean);
  }

  /** Parameters that add a content interaction to a link request. */
  static forLink(source: Element, url: string) {
    const node = parentContent(source);
    if (!node || !acceptsInteraction(node, source)) {
      return "";
    }
    const block = readBlock(node);
    return `&${interactionParameters("click", { ...block, target: block.target || url })}`;
  }
}
