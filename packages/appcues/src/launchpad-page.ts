import { openRoot } from "./launchpad-parts.js";
import { pageRules } from "./launchpad-styles.js";
import { node } from "./nodes.js";

type PageState = "active" | "entering" | "inactive" | "leaving";
export interface PageChange {
  animation?: string;
  front?: boolean;
  state: PageState;
}
export interface Page extends HTMLElement {
  change: (change: PageChange) => Promise<void>;
}

export const createPage = (): CustomElementConstructor =>
  class extends HTMLElement implements Page {
    #page = node("div", { class: "page" }, node("slot"));

    connectedCallback() {
      if (!this.hasAttribute("state")) {
        this.setAttribute("state", "inactive");
      }
      this.inert = this.getAttribute("state") !== "active";
      this.#page.style.minHeight = this.getAttribute("minHeight") ?? "auto";
      openRoot(this, pageRules).replaceChildren(this.#page);
    }

    /** Resolve when the animation of the new state has ended. */
    async change({ animation = "", front = false, state }: PageChange) {
      this.setAttribute("state", state);
      this.toggleAttribute("front", front);
      this.inert = state !== "active";
      this.#page.className = `page ${animation}`;
      await Promise.allSettled(
        this.#page.getAnimations().map(({ finished }) => finished)
      );
    }
  };
