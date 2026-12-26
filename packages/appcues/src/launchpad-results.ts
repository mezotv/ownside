import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, parseValue, textOf } from "@ownside/core/values";

import {
  announce,
  moreIcon,
  newTabIcon,
  openRoot,
  textFor,
} from "./launchpad-parts.js";
import { searchResultsRules } from "./launchpad-styles.js";
import { node } from "./nodes.js";

const plainText = (markup: string) =>
  new DOMParser().parseFromString(markup, "text/html").body.textContent ?? "";
/** The articles that a search has found. */
export const createResults = (): CustomElementConstructor =>
  class extends HTMLElement {
    static observedAttributes = [
      "hasnextpage",
      "pagesize",
      "results",
      "searchterm",
      "state",
      "strings",
    ];
    #status = node("div", {
      "aria-atomic": "true",
      "aria-live": "polite",
      class: "visually-hidden",
      role: "status",
    });
    #announced = "";

    connectedCallback() {
      this.draw();
    }

    attributeChangedCallback() {
      if (this.isConnected) {
        this.draw();
      }
    }

    results(isLoading: boolean): Fields[] {
      if (isLoading) {
        // Rows without a text keep the place of the articles.
        return Array.from(
          { length: Number(this.getAttribute("pageSize") ?? 10) },
          (_empty, index) => ({
            excerpt: `excerpt ${index}`,
            title: `title ${index}`,
            url: `url ${index}`,
          })
        );
      }
      return listOf(parseValue(this.getAttribute("results") ?? "[]")).map(
        fieldsOf
      );
    }

    message(state: string, count: number, term: string) {
      if (state === "showing_results") {
        return count === 1
          ? textFor(this, "results-one", "1 result")
          : textFor(this, "results-other", "{count} results", { count });
      }
      if (state === "error") {
        return textFor(this, "results-error", "Search failed");
      }
      return state === "empty" && term
        ? textFor(this, "results-none", "No results")
        : "";
    }

    draw() {
      const state = this.getAttribute("state") ?? "empty";
      const term = this.getAttribute("searchTerm") ?? "";
      const found = this.results(state === "loading");
      const key = `${state}:${term}`;
      const text = this.message(state, found.length, term);
      if (this.#announced !== key || this.#status.textContent !== text) {
        this.#announced = key;
        this.#status.replaceChildren(node("span", {}, text));
      }
      openRoot(this, searchResultsRules).replaceChildren(
        this.drawContent(state, term, found),
        this.#status
      );
    }

    drawContent(state: string, term: string, found: Fields[]) {
      if (state === "empty" || state === "error") {
        const lines =
          state === "empty"
            ? [`No results for '${term}'`]
            : ["We could not load the results", "Try again later"];
        return node(
          "div",
          { class: "root-wrapper alert-wrapper" },
          ...lines.map((line) => node("p", {}, line))
        );
      }
      const isLoading = state === "loading";
      const wrapper = node(
        "div",
        { class: "root-wrapper", inert: isLoading, loading: String(isLoading) },
        node(
          "ul",
          { class: "article-list" },
          ...found.map((article) => this.drawArticle(article, state))
        )
      );
      if (!isLoading && this.getAttribute("hasNextPage") === "true") {
        const more = node(
          "button",
          { class: "pagination-btn" },
          `See more ${found.length} results`,
          moreIcon()
        );
        more.addEventListener("click", () =>
          announce(this, "onRequestNextPage")
        );
        wrapper.append(more);
      }
      return node("div", { class: "content-wrapper" }, wrapper);
    }

    drawArticle(article: Fields, state: string) {
      const row = node(
        "li",
        {},
        node(
          "a",
          {
            href: textOf(article.url),
            loading: String(state === "loading"),
            rel: "noopener noreferrer",
            target: "_blank",
          },
          node(
            "div",
            { class: `article-title-wrapper ${state}` },
            node("p", {}, textOf(article.title)),
            node(
              "span",
              { class: "visually-hidden" },
              textFor(this, "new-tab", "(opens in a new tab)")
            ),
            newTabIcon()
          ),
          node(
            "p",
            { class: `article-description ${state}` },
            plainText(textOf(article.excerpt) ?? "")
          )
        )
      );
      row.addEventListener("click", () =>
        announce(this, "onLinkClicked", article)
      );
      return row;
    }
  };
