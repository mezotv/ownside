import { later } from "@ownside/core/client";

import {
  announce,
  backIcon,
  openRoot,
  searchIcon,
  spinner,
  textFor,
} from "./launchpad-parts.js";
import { searchHeaderRules } from "./launchpad-styles.js";
import { node } from "./nodes.js";

const typingDelay = 700;
/** The top of a launchpad, which turns into a search field. */
export const createHeader = (): CustomElementConstructor =>
  class extends HTMLElement {
    static observedAttributes = ["loading"];
    #ended = new AbortController();
    #cancel: (() => void) | undefined;
    #lastQuery = "";
    #input = document.createElement("input");
    #submit = node("button", { class: "search-button", type: "submit" });
    #open = node("button", { class: "open-search-button" }, searchIcon());
    #content = node(
      "div",
      { class: "content-container" },
      node("div", { class: "content" }, node("slot")),
      this.#open
    );
    #search = node("div", { class: "search-container hide", inert: true });

    connectedCallback() {
      this.#ended = new AbortController();
      const { signal } = this.#ended;
      this.#input.type = "text";
      this.#input.placeholder = "Type to search";
      this.#input.setAttribute(
        "aria-label",
        textFor(this, "search-label", "Search help articles")
      );
      this.#submit.setAttribute(
        "aria-label",
        textFor(this, "search-submit-name", "Search")
      );
      this.#open.setAttribute(
        "aria-label",
        textFor(this, "search-open-name", "Open search")
      );
      const back = node(
        "button",
        {
          "aria-label": textFor(this, "search-back-name", "Back"),
          class: "return-button",
        },
        backIcon()
      );
      const form = node(
        "form",
        { class: "search-form" },
        this.#input,
        this.#submit
      );
      this.#search.replaceChildren(back, form);
      this.drawState();
      openRoot(this, searchHeaderRules).replaceChildren(
        node("div", { class: "container" }, this.#content, this.#search)
      );
      this.#open.addEventListener("click", () => this.setSearching(true), {
        signal,
      });
      back.addEventListener("click", () => this.setSearching(false), {
        signal,
      });
      form.addEventListener(
        "submit",
        (event) => {
          event.preventDefault();
          this.search();
        },
        { signal }
      );
      this.#input.addEventListener(
        "keyup",
        () => {
          this.#cancel?.();
          this.#cancel = later(signal, typingDelay, () => {
            if (this.#input.value !== this.#lastQuery) {
              this.search();
            }
          });
        },
        { signal }
      );
    }

    disconnectedCallback() {
      this.#ended.abort();
    }

    attributeChangedCallback() {
      this.drawState();
    }

    drawState() {
      this.#submit.replaceChildren(
        this.getAttribute("loading") === "true" ? spinner() : searchIcon()
      );
    }

    search() {
      this.#lastQuery = this.#input.value;
      announce(this, "onSearch", { inputValue: this.#lastQuery });
    }

    setSearching(isSearching: boolean) {
      this.#content.className = `content-container ${isSearching ? "hide" : "show"}`;
      this.#search.className = `search-container ${isSearching ? "show" : "hide"}`;
      this.#content.toggleAttribute("inert", isSearching);
      this.#search.toggleAttribute("inert", !isSearching);
      if (isSearching) {
        this.#input.focus();
        return;
      }
      this.#cancel?.();
      announce(this, "onCancel");
      this.#input.value = "";
      this.#lastQuery = "";
      this.#open.focus();
    }
  };
