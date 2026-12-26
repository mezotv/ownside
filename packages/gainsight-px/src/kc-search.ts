import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { openResult } from "./kc-article.js";
import { openPost } from "./kc-community.js";
import type { Entry } from "./kc-content.js";
import { entriesOf, recordsOf } from "./kc-content.js";
import { drawing } from "./kc-drawings.js";
import { emptyOf } from "./kc-items.js";
import type { SearchField } from "./kc-search-field.js";
import { searchField } from "./kc-search-field.js";
import type { Screen, Stage } from "./kc-stage.js";
import { accountBody, headerOf, onPress, textIn, wordsOf } from "./kc-stage.js";

const textsOf = (value: Value) => textOf(value) ?? "";
const articleTypes = new Set(["ARTICLE", "KNOWLEDGE_BASE_ARTICLE"]);
const linkTypes = new Set(["CUSTOM_LINK", "FUNC_CALL", "LINK"]);

/** The first generation gets a list when there are only articles. */
const resultsIn = (answer: Value): Fields =>
  Array.isArray(answer) ? { articles: answer } : fieldsOf(answer);
interface Tab {
  name: string;
  results: HTMLElement[];
}
const resultOf = (
  title: string,
  description: Node | string,
  isOutside: boolean,
  onOpen: (near: Element) => void
) => {
  const button = element(
    "button",
    { class: "item", type: "button" },
    element(
      "span",
      { class: "words" },
      element("strong", {}, title),
      description ? element("p", {}, description) : null
    ),
    drawing(isOutside ? "link" : "next")
  );
  const node = element("li", {}, button);
  onPress(button, () => onOpen(node));
  return node;
};

/** The search of the knowledge center: a field at home and a screen of results. */
export class CenterSearch {
  readonly homeField: SearchField;
  readonly #body = element("div", { class: "scroll" });
  readonly #screen: Screen;
  readonly #screenField: SearchField;
  readonly #stage: Stage;
  #isOnTop = false;
  #text = "";
  constructor(stage: Stage) {
    this.#stage = stage;
    const { config, signal } = stage;
    const placeholder = textsOf(this.#words.helpText);
    const options = {
      onChange: this.#onChange,
      onSearch: this.#onSearch,
      placeholder,
      signal,
    };
    this.homeField = searchField(options);
    this.#screenField = searchField(options);
    this.homeField.node.hidden = !config.search.searchText;
    const back = () => {
      this.#isOnTop = false;
      this.#onChange("");
      this.homeField.write("");
      stage.back();
    };
    this.#screen = {
      kind: "search",
      node: element(
        "section",
        { class: "screen" },
        headerOf(stage, wordsOf(stage, "searchTitle", "Search"), {
          onBack: back,
        }),
        element("div", { class: "scroll-top row" }, this.#screenField.node),
        this.#body
      ),
    };
  }
  get #words() {
    return fieldsOf(this.#stage.config.search.searchText);
  }
  readonly #onChange = (text: string) => {
    this.#text = text;
    if (!text.trim()) {
      this.#body.replaceChildren(
        emptyOf(textsOf(this.#words.emptySearchMessage))
      );
    }
  };
  readonly #onSearch = (text: string) => {
    if (!text.trim()) {
      return;
    }
    const { actions, config, content, labels, requests } = this.#stage;
    const { hidesEmail, isOwnOnly } = config.search;
    if (isOwnOnly) {
      this.#show({}, text);
      return;
    }
    const email = hidesEmail ? "" : content.person.email;
    actions.searched(text);
    requests.search(text, labels, email || undefined, {
      onAnswer: (answer) => {
        if (text === this.#text) {
          this.#show(resultsIn(answer), text);
        }
      },
    });
  };
  /** Leave the results, as after a click on the way home. */
  forget() {
    this.#isOnTop = false;
    this.#text = "";
    this.homeField.write("");
  }
  #show(answer: Fields, text: string) {
    const isFirst = !this.#isOnTop;
    this.#draw(this.#tabsOf(answer, text));
    if (isFirst) {
      this.#isOnTop = true;
      this.#stage.push(this.#screen);
      this.#screenField.write(text);
      this.#screenField.input.focus({ preventScroll: true });
    }
  }
  #entriesFor(text: string) {
    const { content, recommendation, taskList } = this.#stage;
    const all = [
      ...entriesOf(
        [...content.groups, content.quickLinks].flatMap(({ items }) => items)
      ),
      ...entriesOf(recommendation?.items ?? []),
      ...(taskList?.entries ?? []),
    ];
    const listed = new Set(all.map(({ id }) => id));
    const wanted = text.toLowerCase();
    return content.entries.filter(
      ({ id, name }) => listed.has(id) && name.toLowerCase().includes(wanted)
    );
  }
  #tabsOf(answer: Fields, search: string): Tab[] {
    const { config, settings } = this.#stage;
    const entries = this.#entriesFor(search);
    const own = (isWanted: (type: string) => boolean) =>
      entries
        .filter(({ type }) => isWanted(type))
        .map((entry) => this.#entryResult(entry, search));
    const articles = [
      ...own((type) => articleTypes.has(type)),
      ...recordsOf(answer.articles).map((result) =>
        resultOf(
          textsOf(result.title),
          result.summary ? accountBody(textsOf(result.summary), settings) : "",
          true,
          (near) => openResult(result, { search }, this.#stage, near)
        )
      ),
    ];
    const tours = own(
      (type) => !articleTypes.has(type) && !linkTypes.has(type)
    );
    const links = own((type) => linkTypes.has(type));
    const posts = config.community.enabled
      ? recordsOf(answer.communityContent).map((post) =>
          resultOf(
            textsOf(post.title),
            textIn(textsOf(post.summary), settings),
            false,
            () => openPost(post, search, this.#stage)
          )
        )
      : [];
    const options = fieldsOf(config.search.searchResultTab);
    const isKept = ({ results }: Tab) =>
      results.length > 0 || !options.hideEmptyTabs;
    const tabs = [
      { results: articles, tab: options.articleTab },
      { results: tours, tab: options.engagementTab },
      { results: links, tab: options.linksTab },
      ...(config.community.enabled
        ? [{ results: posts, tab: options.communityTab }]
        : []),
    ]
      .map(({ results, tab }) => {
        const { name, sequence } = fieldsOf(tab);
        return {
          name: textsOf(name),
          place: isNumber(sequence) ? sequence : 0,
          results,
        };
      })
      .toSorted((one, other) => one.place - other.place)
      .filter((tab) => isKept(tab));
    const everything = {
      name: textsOf(options.allResultsTabName),
      results: [...tours, ...articles, ...links, ...posts],
    };
    return tabs.length > 1 && isKept(everything) ? [everything, ...tabs] : tabs;
  }
  #entryResult(entry: Entry, search: string) {
    return resultOf(entry.name, entry.description, false, () =>
      this.#stage.openEntry(entry, { search })
    );
  }
  #draw(tabs: Tab[]) {
    if (!tabs.some(({ results }) => results.length > 0)) {
      this.#body.replaceChildren(emptyOf(textsOf(this.#words.noResultsText)));
      return;
    }
    const list = element("ul", { class: "items whole", role: "tabpanel" });
    const bar = element("div", { class: "tabs", role: "tablist" });
    const choose = (
      button: Element | null | undefined,
      results: HTMLElement[]
    ) => {
      for (const other of bar.children) {
        other.ariaSelected = String(other === button);
      }
      list.replaceChildren(
        ...(results.length > 0
          ? results
          : [emptyOf(textsOf(this.#words.noResultsText))])
      );
    };
    for (const { name, results } of tabs) {
      const button = element(
        "button",
        { role: "tab", type: "button" },
        `${name} (${results.length})`
      );
      onPress(button, () => choose(button, results));
      bar.append(button);
    }
    choose(bar.firstElementChild, tabs[0]?.results ?? []);
    this.#body.replaceChildren(bar, list);
  }
}
