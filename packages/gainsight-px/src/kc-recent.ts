import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isText, listOf, parseValue } from "@ownside/core/values";

const kept = 5;
const read = (name: string) => {
  try {
    return listOf(parseValue(localStorage.getItem(name) ?? "[]"));
  } catch {
    // Storage is switched off.
    return [];
  }
};
const write = (name: string, list: Value[]) => {
  try {
    localStorage.setItem(name, JSON.stringify(list.slice(0, kept)));
  } catch {
    // Nothing is remembered without storage.
  }
};

/** What a person last searched for and opened in one knowledge center. */
export class RecentSearches {
  readonly #contentKey: string;
  readonly #searchKey: string;
  constructor(center: string) {
    this.#contentKey = `px.kc.recentContent.${center}`;
    this.#searchKey = `px.kc.recentSearches.${center}`;
  }
  get searches() {
    return read(this.#searchKey).filter((item) => isText(item));
  }
  get content() {
    return read(this.#contentKey).map((item) => fieldsOf(item));
  }
  addSearch(text: string) {
    const others = this.searches.filter(
      (item) => item.toLowerCase() !== text.toLowerCase()
    );
    write(this.#searchKey, [text, ...others]);
  }
  addContent(item: Fields) {
    const others = this.content.filter(({ id }) => id !== item.id);
    write(this.#contentKey, [item, ...others]);
  }
}
