import { element } from "@ownside/widget/dom";

import { drawing } from "./kc-drawings.js";
import { onPress } from "./kc-stage.js";

const pause = 1000;
export interface SearchField {
  input: HTMLInputElement;
  node: HTMLElement;
  /** Change the text without searching for it. */
  write: (text: string) => void;
}
interface FieldOptions {
  /** Runs at each change. */
  onChange?: (text: string) => void;
  /** Runs once a person stops typing. */
  onSearch: (text: string) => void;
  placeholder: string;
  signal: AbortSignal;
}

export const searchField = ({
  onChange,
  onSearch,
  placeholder,
  signal,
}: FieldOptions): SearchField => {
  const input = element("input", {
    "aria-label": placeholder,
    placeholder,
    type: "search",
  });
  const clear = element("button", {
    "aria-label": "Clear search",
    class: "tool",
    hidden: true,
    type: "button",
  });
  clear.append(drawing("close"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  const write = (text: string) => {
    clearTimeout(timer);
    input.value = text;
    clear.hidden = text === "";
  };
  const change = () => {
    const { value } = input;
    write(value);
    onChange?.(value);
    timer = setTimeout(() => onSearch(value), pause);
  };
  input.addEventListener("input", change);
  onPress(clear, () => {
    input.value = "";
    change();
    input.focus();
  });
  const node = element("div", { class: "search" }, drawing("search"));
  node.append(input, clear);
  return { input, node, write };
};
