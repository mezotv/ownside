import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { announce, openRoot, spinner, textFor } from "./launchpad-parts.js";
import { flowsListInner, flowsListRules } from "./launchpad-styles.js";
import type { Child } from "./nodes.js";
import { node } from "./nodes.js";

export interface ListServices {
  /** The flows that the visitor can open on this page. */
  flows: (orderBy: string) => Promise<Fields[]>;
}
const nothing = "Nothing to see here at the moment";
/** Flows of the account that the visitor can start from the launchpad. */
export const createFlowsList = (
  services: () => ListServices | undefined
): CustomElementConstructor =>
  class extends HTMLElement {
    async connectedCallback() {
      const root = openRoot(this, flowsListRules);
      const show = (...content: Child[]) =>
        root.replaceChildren(
          node(
            "div",
            { class: "container" },
            node("slot", { name: "title" }),
            ...content
          )
        );
      show(node("div", { class: "loading" }, spinner()));
      try {
        const found =
          (await services()?.flows(
            this.getAttribute("orderBy") ?? "sort_order"
          )) ?? [];
        const limit = Number(this.getAttribute("limit") ?? 5);
        const items = found.slice(0, limit);
        show(
          items.length > 0
            ? this.drawList(items)
            : node("slot", { name: "empty-message" }, node("p", {}, nothing))
        );
      } catch {
        show(node("div", { class: "error-message" }, nothing));
      }
    }

    listName() {
      const key = this.getAttribute("list-name-key");
      return (
        this.querySelector('[refElement="list-container"]')?.getAttribute(
          "aria-label"
        ) ||
        this.querySelector(':scope > [slot="title"]')?.textContent?.trim() ||
        (key ? textFor(this, key, "") : "")
      );
    }

    drawList(items: Fields[]) {
      return node(
        "appcues-use-ref",
        {
          "aria-label": this.listName() || null,
          defaultStyle: flowsListInner,
          fallbackTag: "ul",
          "inner-role": "list",
          name: "list-container",
        },
        ...items.map((item) => this.drawItem(item))
      );
    }

    drawItem({ id, name, public_name: publicName }: Fields) {
      const detail = { id, name, publicName };
      const click = () => announce(this, "flow-item-clicked", detail);
      const row = node(
        "li",
        {},
        node(
          "span",
          { class: "item-button", part: "item", role: "button", tabindex: 0 },
          node(
            "appcues-use-ref",
            { fallbackTag: "span", name: "list-item", part: "item-title" },
            textOf(publicName) ?? textOf(name)
          )
        )
      );
      row.addEventListener("click", click);
      row.addEventListener("keydown", (event) => {
        if (event.code === "Enter" || event.code === "Space") {
          event.preventDefault();
          click();
        }
      });
      row.addEventListener("mouseover", () =>
        announce(this, "flow-item-hovered", detail)
      );
      return row;
    }
  };
