import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { saveAnswers } from "./experience-actions.js";
import type { HookCallback, Trait, TraitContext } from "./experience-types.js";
import { selectorOf } from "./experience-types.js";

type Field = HTMLInputElement | HTMLTextAreaElement;
const other = "data-appcues-survey-other";
/** Keep an "other" option and its text field together. */
const syncOthers = (root: ParentNode, changed?: EventTarget | null) => {
  for (const option of root.querySelectorAll(`[${other}]`)) {
    const choice = option.querySelector<HTMLInputElement>(
      'input[type="radio"], input[type="checkbox"]'
    );
    const field = option.querySelector<HTMLInputElement>('[id^="other-text-"]');
    if (!choice || !field) {
      continue;
    }
    const text = field.value.trim();
    if (changed === field) {
      choice.checked = text !== "";
    } else if (changed === choice && choice.checked) {
      field.focus();
    } else if (!changed && !text) {
      choice.checked = false;
    }
    if (changed !== field && !choice.checked && field.value) {
      field.value = "";
    }
    if (choice.checked && text) {
      choice.value = text;
    }
    if (field.placeholder) {
      choice.setAttribute("aria-label", field.placeholder);
      field.setAttribute("aria-label", field.placeholder);
    }
  }
};
const showCounts = (root: ParentNode) => {
  for (const counter of root.querySelectorAll('[id^="counter-"]')) {
    const field = counter
      .closest("fieldset")
      ?.querySelector<Field>("input[maxlength], textarea[maxlength]");
    if (field && field.maxLength > 0) {
      const text = `${field.value.length}/${field.maxLength}`;
      if (counter.textContent !== text) {
        counter.textContent = text;
      }
    }
  }
};
const hasWrongCount = (group: Element) => {
  const options = [
    ...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ];
  const limit = (name: string) => Number(group.getAttribute(name) ?? 0);
  const chosen = options.filter(({ checked }) => checked).length;
  const least = Math.min(
    limit("data-appcues-survey-min-options"),
    options.length
  );
  const most = limit("data-appcues-survey-max-options");
  return options.length > 0 && (chosen < least || (most > 0 && chosen > most));
};
const hasError = (group: Element) =>
  hasWrongCount(group) ||
  [...group.querySelectorAll<Field>("input, select, textarea")].some(
    (field) => field.willValidate && !field.validity.valid
  );
const isValid = (form: HTMLFormElement) =>
  form.checkValidity() &&
  ![...form.querySelectorAll("fieldset")].some(hasWrongCount);

/** Check the answers of a survey before it is sent, and keep them. */
export const survey: Trait = ({ addHook }) => {
  let active: AbortController | undefined;
  let hasTried = false;
  const connect: HookCallback = ({
    getContainer,
    getExperienceId,
  }: TraitContext) => {
    active?.abort();
    const root = getContainer();
    if (!root) {
      return;
    }
    active = new AbortController();
    const { signal } = active;
    const showErrors = () => {
      for (const text of root.querySelectorAll<HTMLElement>('[id^="error-"]')) {
        const group = text.closest("fieldset");
        const isShown = hasTried && group !== null && hasError(group);
        text.style.visibility = isShown ? "visible" : "hidden";
      }
    };
    for (const form of root.querySelectorAll("form")) {
      form.addEventListener(
        "submit",
        (event) => {
          event.preventDefault();
          syncOthers(form);
          saveAnswers(getExperienceId(), form);
        },
        { signal }
      );
    }
    root.addEventListener(
      "click",
      (event) => {
        const pressed =
          event.target instanceof Element
            ? event.target.closest<HTMLButtonElement | HTMLInputElement>(
                "button, input"
              )
            : null;
        const form = pressed?.type === "submit" ? pressed.form : null;
        if (!pressed || !form?.isConnected) {
          return;
        }
        event.preventDefault();
        syncOthers(root);
        hasTried = true;
        showErrors();
        if (isValid(form)) {
          form.requestSubmit(pressed);
        } else {
          event.stopImmediatePropagation();
        }
      },
      { capture: true, signal }
    );
    root.addEventListener(
      "input",
      ({ target }) => {
        syncOthers(root, target);
        if (hasTried) {
          showErrors();
        }
        showCounts(root);
      },
      { signal }
    );
    syncOthers(root);
    showErrors();
    showCounts(root);
  };
  addHook("step.postrender", connect);
  addHook("step.container_change", connect);
  addHook("step.end", () => {
    active?.abort();
    active = undefined;
    hasTried = false;
  });
};

interface Connection {
  callbackFn: string;
  el: Record<string, ((state: Fields) => void) | undefined>;
}
/** State that elements of a launchpad share. They connect with an event. */
export const store: Trait = ({ addHook, registerAction }, config) => {
  let state = fieldsOf(config.initialState);
  let connected: Connection[] = [];
  const tell = ({ callbackFn, el }: Connection) => el[callbackFn]?.(state);
  addHook("step.begin", ({ signal }) => {
    state = fieldsOf(config.initialState);
    connected = [];
    document.addEventListener(
      `${String(config.id)}:connect`,
      (event) => {
        // SAFETY: Only elements of this package send the event, with this detail.
        const { detail } = event as CustomEvent<Connection>;
        connected = [...connected, detail];
        tell(detail);
      },
      { signal }
    );
  });
  registerAction("setState", ({ stateKey }, _context, cause) => {
    // SAFETY: Elements of an experience only send plain values.
    const value =
      cause instanceof CustomEvent ? (cause.detail as Value) : undefined;
    state = { ...state, [String(stateKey)]: value };
    for (const connection of connected) {
      tell(connection);
    }
  });
};

interface PageStack extends Element {
  back: () => void;
  open: (
    page: Element | null,
    options: { transition: string }
  ) => Promise<void>;
}
const find = (
  selector: string,
  { querySelector, reportError }: TraitContext
) => {
  const [found, ...others] = querySelector(selector);
  if (others.length > 0) {
    reportError(
      "The target element is duplicated, please provide a more specific selector"
    );
  }
  if (!found) {
    reportError("The target element is not found");
  }
  return found;
};
/** Search the help centre of the account from a launchpad. */
export const knowledgeBase: Trait = ({ addHook, registerAction }, config) => {
  let parts:
    | {
        container: Element;
        header: Element;
        pages: PageStack;
        results: Element;
      }
    | undefined;
  let opening: Promise<unknown> | undefined;
  let experienceId = "";
  let connection: AbortController | undefined;
  const search = (event: Event) => {
    if (!config.integrationConnected || !parts) {
      return;
    }
    const { container, header, pages, results } = parts;
    // SAFETY: The search header of this package sends this detail.
    const { inputValue } = (event as CustomEvent<Fields>).detail;
    results.setAttribute("searchTerm", String(inputValue));
    results.setAttribute("state", "loading");
    header.setAttribute("loading", "true");
    const show = async () => {
      await opening;
      await pages.open(results.closest("appcues-page"), {
        transition: "sheet",
      });
    };
    opening = show();
    container.scrollTop = 0;
    window.dispatchEvent(
      new CustomEvent("appcues:launchpad_search", {
        detail: {
          experienceId,
          integrationId: config.integrationId,
          query: inputValue,
        },
      })
    );
  };
  const cancel = async () => {
    if (!config.integrationConnected) {
      return;
    }
    await opening;
    const page = parts?.results.closest("appcues-page");
    if (page?.getAttribute("state") !== "inactive") {
      parts?.pages.back();
    }
  };
  addHook("step.begin", ({ getExperienceId, signal }) => {
    experienceId = getExperienceId();
    window.addEventListener(
      `appcues:launchpad_search_response:${experienceId}`,
      (event) => {
        // SAFETY: The client of this package sends the answer as this detail.
        const { results } = (event as CustomEvent<Fields>).detail;
        const isEmpty = Array.isArray(results) && results.length === 0;
        parts?.results.setAttribute(
          "state",
          isEmpty ? "empty" : "showing_results"
        );
        parts?.results.setAttribute("results", JSON.stringify(results));
        parts?.header.setAttribute("loading", "false");
      },
      { signal }
    );
    window.addEventListener(
      `appcues:launchpad_search_error:${experienceId}`,
      () => {
        parts?.results.setAttribute("state", "error");
        parts?.header.setAttribute("loading", "false");
      },
      { signal }
    );
  });
  addHook("step.end", () => {
    connection?.abort();
    parts = undefined;
  });
  registerAction("bindListeners", (_config, context) => {
    if (parts) {
      return;
    }
    const pages = find(selectorOf(config.navigation), context);
    const header = find("appcues-search-header", context);
    const results = find("appcues-search-results", context);
    const container = find("#launchpad-container", context);
    if (!pages || !header || !results || !container) {
      return;
    }
    // SAFETY: The account's selector names the page stack element of this package.
    parts = { container, header, pages: pages as PageStack, results };
    connection = new AbortController();
    const signal = AbortSignal.any([connection.signal, context.signal]);
    header.addEventListener("onSearch", search, { signal });
    header.addEventListener(
      "onCancel",
      () => {
        void cancel();
      },
      { signal }
    );
  });
};
