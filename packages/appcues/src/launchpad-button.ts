import type { Fields } from "@ownside/core/values";
import { isNumber, textOf } from "@ownside/core/values";

import { openRoot, textFor } from "./launchpad-parts.js";
import { checklistRules } from "./launchpad-styles.js";
import { node } from "./nodes.js";

const countOf = (value: string | null) => {
  const count = Math.trunc(Number(value ?? 0));
  return isNumber(count) ? count : 0;
};
const longList = 8;
/** The button of a launchpad, which also holds the progress of a checklist in the same corner. */
export const createChecklistWrapper = (): CustomElementConstructor =>
  class extends HTMLElement {
    static observedAttributes = [
      "activecolor",
      "completeditems",
      "hovercolor",
      "strings",
      "title",
      "totalitems",
    ];
    #list = { completed: 0, id: "", name: "Checklist", total: 0 };
    #ended = new AbortController();

    connectedCallback() {
      this.#ended = new AbortController();
      const { signal } = this.#ended;
      window.addEventListener(
        "appcues:checklist_ready",
        (event) => {
          // SAFETY: The checklists of this package send the event with this detail.
          const { detail } = event as CustomEvent<Fields>;
          this.#list = {
            completed: Number(detail.completedItems),
            id: String(detail.id),
            name: textOf(detail.name) ?? "",
            total: Number(detail.totalItems),
          };
          this.draw();
          window.dispatchEvent(
            new CustomEvent("appcues:confirm_checklist_ready")
          );
        },
        { signal }
      );
      window.addEventListener(
        "appcues:checklist_close",
        () => {
          this.#list = { completed: 0, id: "", name: "Checklist", total: 0 };
          this.draw();
        },
        { signal }
      );
      this.draw();
    }

    disconnectedCallback() {
      this.#ended.abort();
    }

    attributeChangedCallback(
      name: string,
      _before: string | null,
      value: string | null
    ) {
      if (name === "totalitems") {
        this.#list.total = Math.max(countOf(value), 0);
      } else if (name === "completeditems") {
        this.#list.completed = Math.min(
          Math.max(countOf(value), 0),
          this.#list.total
        );
      } else if (name === "title") {
        this.#list.name = value || "Checklist";
      } else if (name === "hovercolor") {
        this.style.setProperty("--launcher-hover-color", value || "#4848eb");
      } else if (name === "activecolor") {
        this.style.setProperty("--launcher-active-color", value || "#8c8cff");
      }
      if (this.isConnected) {
        this.draw();
      }
    }

    toggle(forceClose: boolean) {
      window.dispatchEvent(
        new CustomEvent("appcues:toggle_checklist", {
          detail: { checklistId: this.#list.id, forceClose },
        })
      );
    }

    drawSlot() {
      const slot = document.createElement("slot");
      slot.addEventListener("slotchange", () => {
        const [button] = slot
          .assignedElements({ flatten: true })
          .flatMap((item) => [...item.querySelectorAll("button")]);
        if (button) {
          this.style.setProperty(
            "--launcher-main-color",
            getComputedStyle(button).backgroundColor
          );
        }
      });
      return slot;
    }

    draw() {
      const { completed, name, total } = this.#list;
      const wrapper = node("div", { class: "btn-wrapper" });
      if (total === 0) {
        wrapper.append(this.drawSlot());
      } else {
        const bars =
          total > longList
            ? [node("progress", { id: "items", max: total, value: completed })]
            : Array.from({ length: total }, (_empty, index) =>
                node("div", {
                  class: `progress-bar ${index < completed ? "completed" : ""}`,
                })
              );
        const button = node(
          "button",
          {},
          node(
            "div",
            { class: "checklist-content" },
            name,
            node(
              "div",
              { "aria-hidden": "true", class: "progress-wrapper" },
              ...bars
            ),
            node(
              "span",
              { class: "visually-hidden" },
              textFor(
                this,
                "checklist-progress",
                "({completed} of {total} complete)",
                { completed, total }
              )
            )
          )
        );
        button.addEventListener("click", () => this.toggle(false));
        const slotted = node(
          "div",
          { class: "slot-wrapper active" },
          this.drawSlot()
        );
        slotted.addEventListener("click", () => this.toggle(true), {
          capture: true,
        });
        wrapper.append(button, slotted);
      }
      openRoot(this, checklistRules).replaceChildren(wrapper);
    }
  };
