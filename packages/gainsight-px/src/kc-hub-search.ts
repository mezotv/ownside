import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { recordsOf } from "./kc-content.js";
import { keptOf, openHit, resultOf } from "./kc-hits.js";
import { emptyOf } from "./kc-items.js";
import { RecentSearches } from "./kc-recent.js";
import type { SearchField } from "./kc-search-field.js";
import { searchField } from "./kc-search-field.js";
import type { Screen, Stage } from "./kc-stage.js";
import { headerOf, onPress, wordsOf } from "./kc-stage.js";

const pause = 300;
const mostMatches = 6;
const margin = "200px";
const textsOf = (value: Value) => textOf(value) ?? "";
type Status = "done" | "failed" | "idle" | "loading";

const rowOf = (content: Node | string, onOpen: () => void) => {
  const button = element("button", { class: "item", type: "button" }, content);
  onPress(button, onOpen);
  return element("li", {}, button);
};
const listOfRows = (title: string, rows: HTMLElement[]) =>
  element(
    "section",
    {},
    element("h3", {}, title),
    element("ul", { class: "items" }, ...rows)
  );
/** Mark the words of the search in a title. */
const markedOf = (title: string, search: string) => {
  const node = element("strong", {});
  const wanted = search.toLowerCase();
  const text = title.toLowerCase();
  let from = 0;
  for (
    let at = text.indexOf(wanted);
    at !== -1;
    at = text.indexOf(wanted, from)
  ) {
    if (at > from) {
      node.append(element("span", {}, title.slice(from, at)));
    }
    from = at + wanted.length;
    node.append(element("mark", {}, title.slice(at, from)));
  }
  if (from === 0) {
    node.append(title);
  } else if (from < title.length) {
    node.append(element("span", {}, title.slice(from)));
  }
  return node;
};

/** The search of the content hub: articles, posts and courses in one list. */
export class HubSearch {
  readonly homeField: SearchField;
  readonly #body = element("div", { class: "scroll" });
  readonly #field: SearchField;
  readonly #recent: RecentSearches;
  readonly #screen: Screen;
  readonly #stage: Stage;
  readonly #found = new Map<string, Value>();
  readonly #end = element("div", {});
  readonly #watch: IntersectionObserver;
  #text = "";
  /** Whether the search of the knowledge center itself is still running. */
  #isWaiting = false;
  #isOnTop = false;
  #status: Status = "idle";
  #hits: Fields[] = [];
  #settled = "";
  #page = 0;
  #pages = 0;
  #isLoadingMore = false;
  #hasMoreFailed = false;
  /** Answers to earlier searches no longer count. */
  #round = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  constructor(stage: Stage) {
    this.#stage = stage;
    this.#recent = new RecentSearches(stage.config.id);
    const { signal } = stage;
    const placeholder = textsOf(this.#words.helpText);
    this.homeField = searchField({
      onChange: (text) => {
        this.#text = text;
      },
      onSearch: (text) => {
        if (text.trim()) {
          this.#open();
        }
      },
      placeholder,
      signal,
    });
    this.homeField.input.addEventListener("click", this.#open);
    this.#field = searchField({
      onChange: this.#change,
      onSearch: this.#searchCenter,
      placeholder,
      signal,
    });
    for (const { input } of [this.homeField, this.#field]) {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          this.#open();
        }
      });
    }
    const onBack = () => {
      this.forget();
      stage.back();
    };
    this.#screen = {
      kind: "search",
      node: element(
        "section",
        { class: "screen" },
        headerOf(stage, wordsOf(stage, "searchTitle", "Search"), { onBack }),
        element("div", { class: "scroll-top row" }, this.#field.node),
        this.#body
      ),
    };
    this.#watch = new IntersectionObserver(
      (changes) => {
        if (changes.some(({ isIntersecting }) => isIntersecting)) {
          this.#loadMore();
        }
      },
      { root: this.#body, rootMargin: margin }
    );
    stage.requests.watchHub(() => this.#searchHub(), signal);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(this.#timer);
        this.#watch.disconnect();
      },
      { once: true }
    );
  }
  get #words() {
    return fieldsOf(this.#stage.config.search.searchText);
  }
  get #suggestions() {
    const { enableSuggestions, suggestion1, suggestion2, suggestion3 } =
      fieldsOf(this.#stage.config.search.federatedSearchConfiguration);
    return enableSuggestions
      ? [suggestion1, suggestion2, suggestion3]
          .map((text) => textsOf(text))
          .filter((text) => text.trim())
      : [];
  }
  forget() {
    this.#isOnTop = false;
    this.homeField.write("");
    this.#field.write("");
    this.#change("");
  }
  readonly #open = () => {
    if (this.#isOnTop) {
      return;
    }
    const text = this.#text;
    this.#isOnTop = true;
    this.homeField.write(text);
    this.#stage.push(this.#screen);
    this.#field.write(text);
    this.#field.input.focus({ preventScroll: true });
    this.#change(text);
  };
  readonly #change = (text: string) => {
    this.#text = text;
    this.#isWaiting = text !== "";
    this.#body.scrollTo(0, 0);
    this.#searchHub();
  };
  /** Search for a text that a person has chosen instead of typed. */
  #choose(text: string) {
    this.#field.write(text);
    this.#change(text);
    this.#searchCenter(text);
  }
  /** Search in the knowledge center itself, which counts the search. */
  readonly #searchCenter = (text: string) => {
    if (!text.trim()) {
      return;
    }
    const { actions, content, labels, requests } = this.#stage;
    const finish = () => {
      if (text === this.#text) {
        this.#finish();
      }
    };
    actions.searched(text);
    requests.search(text, labels, content.person.email, {
      onAnswer: finish,
      onFailure: finish,
    });
  };
  #finish() {
    const text = this.#text.trim();
    if (this.#isWaiting && text) {
      this.#recent.addSearch(text);
    }
    this.#isWaiting = false;
    this.#draw();
  }
  /** Search the hub once a person pauses, if the login came with a key. */
  #searchHub() {
    clearTimeout(this.#timer);
    this.#round += 1;
    this.#page = 0;
    this.#isLoadingMore = false;
    this.#hasMoreFailed = false;
    const text = this.#text.trim();
    if (!this.#isOnTop || !text || !this.#stage.requests.hub) {
      this.#status = "idle";
      this.#hits = [];
      this.#settled = "";
      this.#draw();
      return;
    }
    this.#status = "loading";
    this.#draw();
    this.#timer = setTimeout(() => this.#ask(text, 0), pause);
  }
  #ask(text: string, page: number) {
    const { requests } = this.#stage;
    const round = this.#round;
    const key = JSON.stringify([requests.hub?.key, text, page]);
    const take = (answer: Value) => {
      this.#found.set(key, answer);
      if (round === this.#round) {
        this.#receive(answer, text, page);
      }
    };
    if (this.#found.has(key)) {
      take(this.#found.get(key));
      return;
    }
    requests.searchHub(text, page, {
      onAnswer: take,
      onFailure: () => {
        if (round === this.#round) {
          this.#fail(text, page);
        }
      },
    });
  }
  #receive(answer: Value, text: string, page: number) {
    const [result = {}] = recordsOf(fieldsOf(answer).results);
    const hits = recordsOf(result.hits);
    const known = new Set(this.#hits.map(({ objectID }) => objectID));
    this.#hits =
      page === 0
        ? hits
        : [...this.#hits, ...hits.filter((hit) => !known.has(hit.objectID))];
    this.#pages = isNumber(result.nbPages) ? result.nbPages : 0;
    this.#page = page;
    this.#isLoadingMore = false;
    this.#settle("done", text);
  }
  #fail(text: string, page: number) {
    if (page > 0) {
      this.#isLoadingMore = false;
      this.#hasMoreFailed = true;
      this.#draw();
      return;
    }
    this.#hits = [];
    this.#settle("failed", text);
  }
  #settle(status: Status, text: string) {
    this.#status = status;
    this.#settled = text;
    if (this.#isWaiting) {
      this.#finish();
    } else {
      this.#draw();
    }
  }
  readonly #loadMore = () => {
    if (this.#isLoadingMore || this.#page + 1 >= this.#pages) {
      return;
    }
    this.#isLoadingMore = true;
    this.#hasMoreFailed = false;
    this.#draw();
    this.#ask(this.#settled, this.#page + 1);
  };
  #draw() {
    this.#watch.disconnect();
    this.#body.replaceChildren(...this.#contents());
    if (this.#end.isConnected) {
      this.#watch.observe(this.#end);
    }
  }
  #contents(): Node[] {
    if (!this.#text.trim()) {
      return this.#beginning();
    }
    if (this.#stage.requests.hub) {
      return this.#results();
    }
    return this.#isWaiting ? this.#matches() : [this.#nothing()];
  }
  #nothing() {
    return emptyOf(`No results for: "${this.#text}"`);
  }
  /** What people see before they type. */
  #beginning() {
    const { content, searches } = this.#recent;
    if (content.length + searches.length === 0) {
      const texts = this.#suggestions;
      return texts.length > 0
        ? [listOfRows("Try Suggestions", this.#textRows(texts))]
        : [emptyOf(textsOf(this.#words.emptySearchMessage))];
    }
    const contentRows = content.map((item) =>
      rowOf(textsOf(item.title), () =>
        openHit(fieldsOf(item.detail), "", this.#stage, this.#body)
      )
    );
    return [
      ...(contentRows.length > 0
        ? [listOfRows("Recent Content", contentRows)]
        : []),
      ...(searches.length > 0
        ? [listOfRows("Recent Searches", this.#textRows(searches))]
        : []),
    ];
  }
  #textRows(texts: string[]) {
    return texts.map((text) => rowOf(text, () => this.#choose(text)));
  }
  /** Earlier searches and suggestions with the text, while PX searches. */
  #matches() {
    const wanted = this.#text.trim().toLowerCase();
    const matches = new Map(
      [...this.#recent.searches, ...this.#suggestions]
        .toReversed()
        .map((text) => [text.trim().toLowerCase(), text])
    );
    const texts = [...matches]
      .toReversed()
      .filter(([text]) => text.includes(wanted))
      .map(([, text]) => text)
      .slice(0, mostMatches);
    return texts.length > 0
      ? [listOfRows("Results", this.#textRows(texts))]
      : [];
  }
  #results(): Node[] {
    if (this.#hits.length === 0) {
      switch (this.#status) {
        case "done": {
          return [this.#nothing()];
        }
        case "failed": {
          return [emptyOf("Something went wrong. Please try again.")];
        }
        default: {
          return [emptyOf("Searching…")];
        }
      }
    }
    const search = this.#text;
    const rows = this.#hits.map((hit) =>
      rowOf(markedOf(textsOf(hit.title), search.trim()), () => {
        const result = resultOf(hit);
        if (openHit(result, search, this.#stage, this.#body)) {
          this.#recent.addContent(keptOf(result));
        }
      })
    );
    return [listOfRows("Results", rows), ...this.#more()];
  }
  /** The end of the list, which loads the next page once it is near. */
  #more() {
    if (this.#isLoadingMore) {
      return [emptyOf("Searching…")];
    }
    if (this.#hasMoreFailed) {
      const button = element(
        "button",
        { class: "more", type: "button" },
        "Couldn't load more results. Try again"
      );
      onPress(button, this.#loadMore);
      return [button];
    }
    return this.#page + 1 < this.#pages ? [this.#end] : [];
  }
}
