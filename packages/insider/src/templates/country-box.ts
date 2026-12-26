import { later } from "@ownside/core/client";

import { findCountry } from "./country-search.js";
import { setStyle, within } from "./dom.js";
import type { PhoneNumbers } from "./phone.js";

/** Countries whose numbers have different lengths: how many digits can follow. */
const moreDigits = new Map([
  ["id", 4],
  ["my", 1],
]);
const pageSize = 10;
const pause = 200;
const searchTime = 500;

const isInView = (element: Element) => {
  const { bottom, left, right, top } = element.getBoundingClientRect();
  return top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth;
};
const reveal = (element: Element) => {
  if (!isInView(element)) {
    element.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
};
const countryOf = (option: HTMLElement) => ({
  code:
    option instanceof HTMLOptionElement
      ? option.value.replaceAll(/[+()]/gu, "")
      : (option.dataset.dialCode ?? ""),
  country: (option.dataset.countryName ?? "").toLowerCase(),
  name:
    option instanceof HTMLOptionElement
      ? option.textContent.trim()
      : (option.querySelector(".country-name")?.textContent ?? "").trim(),
});
/** Scroll the list, not the page, so that the option is visible. */
const scrollTo = (list: HTMLElement, option: HTMLElement) => {
  if (list.clientHeight >= list.scrollHeight) {
    return;
  }
  const { offsetHeight: height, offsetTop: top } = option;
  if (top < list.scrollTop) {
    list.scrollTo(0, top);
  } else if (top + height > list.scrollTop + list.offsetHeight) {
    list.scrollTo(0, top - list.offsetHeight + height);
  }
};
const targetOf = (key: string, active: number, last: number) => {
  const targets = new Map([
    ["ArrowDown", Math.min(last, active + 1)],
    ["ArrowUp", Math.max(0, active - 1)],
    ["End", last],
    ["Home", 0],
    ["PageDown", Math.min(last, active + pageSize)],
    ["PageUp", Math.max(0, active - pageSize)],
  ]);
  return targets.get(key);
};
const isTyping = ({ altKey, ctrlKey, key, metaKey }: KeyboardEvent) =>
  key === "Backspace" ||
  key === "Clear" ||
  (key.length === 1 && key !== " " && !altKey && !ctrlKey && !metaKey);

/** A list of countries next to a phone field that also works with the keyboard. */
export const createCountryBox = (
  life: AbortSignal,
  combo: HTMLElement,
  {
    countries,
    location,
    phone,
  }: {
    /** A copy of the country list. */
    countries: DocumentFragment;
    /** The visitor's country. */
    location: string;
    phone: PhoneNumbers;
  }
) => {
  const parent = combo.parentElement;
  const [list] = within(parent, "[role=listbox]");
  const input = [...(parent?.children ?? [])].find(
    (child) => child instanceof HTMLInputElement
  );
  if (!list || !input) {
    return;
  }
  const [flag] = within(
    combo,
    ".ins-phone-country-code-content .ins-country-flag"
  );
  const [label] = within(
    combo,
    ".ins-phone-country-code-content .ins-dial-code"
  );
  const state = { active: 0, isOpen: false, isPaused: false, search: "" };
  let endPause: (() => void) | undefined;
  let endSearch: (() => void) | undefined;

  const initial = (
    input.dataset.defaultCountry === "true"
      ? location
      : input.getAttribute("country-code") || location
  ).toLowerCase();
  list.replaceChildren(countries);
  const options = [...list.children].filter(
    (child) => child instanceof HTMLElement
  );
  const names = options.map((option) => countryOf(option).name);

  /** Ignore clicks and focus changes for a moment. */
  const pauseEvents = () => {
    endPause?.();
    state.isPaused = true;
    endPause = later(life, pause, () => {
      state.isPaused = false;
    });
  };
  const resumeEvents = () => {
    endPause?.();
    state.isPaused = false;
  };
  const mark = (index: number) => {
    state.active = index;
    combo.setAttribute("aria-activedescendant", `${combo.id}-${index}`);
    for (const [place, option] of options.entries()) {
      option.classList.toggle("option-current", place === index);
    }
    const option = options[index];
    if (option) {
      scrollTo(list, option);
      reveal(option);
    }
  };
  const select = (index: number) => {
    state.active = index;
    for (const [place, option] of options.entries()) {
      option.setAttribute("aria-selected", String(place === index));
      if (option instanceof HTMLOptionElement) {
        option.selected = place === index;
      }
    }
    const option = options[index];
    if (!option) {
      return;
    }
    const { code, country } = countryOf(option);
    if (label) {
      label.textContent = `+${code.toUpperCase()}`;
    }
    flag?.setAttribute("class", `ins-country-flag ${country}`);
    input.setAttribute("country-code", country);
    input.dataset.dialCode = code;
    const example = phone.example?.(country);
    if (example !== undefined) {
      input.setAttribute("placeholder", example);
    }
    input.value = "";
  };
  const showPicker = () => {
    if (list instanceof HTMLSelectElement) {
      try {
        list.showPicker();
      } catch {
        // Browsers open the list only right after a click.
        list.focus();
      }
    }
  };
  const open = (isOpen: boolean, movesFocus = true) => {
    if (state.isOpen === isOpen) {
      return;
    }
    state.isOpen = isOpen;
    combo.setAttribute("aria-expanded", String(isOpen));
    list.classList.toggle("ins-display-none", !isOpen);
    combo.setAttribute(
      "aria-activedescendant",
      isOpen ? `${combo.id}-${state.active}` : ""
    );
    if (isOpen) {
      showPicker();
    } else {
      reveal(combo);
    }
    if (movesFocus) {
      combo.focus();
    }
  };
  const search = (key: string) => {
    open(true);
    endSearch?.();
    endSearch = later(life, searchTime, () => {
      state.search = "";
    });
    state.search += key;
    const found = findCountry(names, state.search, state.active + 1);
    if (found === -1) {
      endSearch();
      state.search = "";
    } else {
      mark(found);
    }
  };

  const pressOpen = (event: KeyboardEvent) => {
    const { altKey, key } = event;
    if (key === "Enter" || key === " " || (key === "ArrowUp" && altKey)) {
      event.preventDefault();
      event.stopPropagation();
      select(state.active);
      open(false);
      return;
    }
    if (key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      open(false);
      return;
    }
    const target = altKey
      ? undefined
      : targetOf(key, state.active, options.length - 1);
    if (target === undefined) {
      open(false);
    } else {
      event.preventDefault();
      mark(target);
    }
  };
  const press = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === "Home" || key === "End") {
      open(true);
      event.preventDefault();
      mark(targetOf(key, state.active, options.length - 1) ?? 0);
    } else if (isTyping(event)) {
      search(key);
    } else if (state.isOpen) {
      pressOpen(event);
    } else if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) {
      event.preventDefault();
      open(true);
    }
  };
  const leave = ({ relatedTarget }: FocusEvent) => {
    const isInList =
      relatedTarget instanceof Node && list.contains(relatedTarget);
    if (!state.isPaused && !isInList && state.isOpen) {
      select(state.active);
      open(false, false);
    }
  };
  const once = { signal: life };
  const followSelect = (element: HTMLSelectElement) => {
    element.addEventListener(
      "change",
      () => {
        state.isPaused = false;
        select(element.selectedIndex);
        open(false, false);
      },
      once
    );
    element.addEventListener(
      "blur",
      () => {
        state.isPaused = false;
        open(false, false);
      },
      once
    );
  };
  const followOptions = () => {
    combo.addEventListener("blur", leave, once);
    combo.addEventListener("keydown", press, once);
    for (const [index, option] of options.entries()) {
      option.addEventListener(
        "click",
        (event) => {
          event.stopPropagation();
          resumeEvents();
          mark(index);
          select(index);
          open(false);
        },
        once
      );
      option.addEventListener("mousedown", pauseEvents, once);
    }
  };

  for (const [index, option] of options.entries()) {
    option.setAttribute("role", "option");
    option.id = `${combo.id}-${index}`;
    if (countryOf(option).country === initial) {
      mark(index);
      select(index);
    }
  }
  combo.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!state.isPaused) {
        open(!state.isOpen, false);
        pauseEvents();
      }
    },
    once
  );
  input.addEventListener(
    "input",
    () => {
      const country = input.getAttribute("country-code") ?? "";
      const more = moreDigits.get(country);
      if (!more || input.value.length > 1) {
        return;
      }
      const example = phone.example?.(country);
      if (example !== undefined) {
        input.setAttribute(
          "placeholder",
          /^\d+$/u.test(input.value) ? example + "[0]".repeat(more) : example
        );
      }
      requestAnimationFrame(() =>
        input.dispatchEvent(new Event("focusin", { bubbles: true }))
      );
    },
    once
  );
  if (list instanceof HTMLSelectElement) {
    followSelect(list);
  } else {
    followOptions();
  }
};
/** Let the list extend over the edges of the box around it. */
export const showOverflow = (combo: HTMLElement) => {
  if (combo.parentElement) {
    setStyle(combo.parentElement, { overflow: "visible" });
  }
};
