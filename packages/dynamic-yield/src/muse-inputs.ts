import { later } from "@ownside/core/client";

import { longestQuestion } from "./muse-settings.js";
import type { MuseSettings } from "./muse-settings.js";
import type { Composer, MuseView } from "./muse-view.js";

const lineHeight = 44;
const twoLines = 62;
const threeLines = 82;

interface InputOptions {
  /** Whether the list of suggestions belongs next to what the visitor typed. */
  hidesSuggestions: (text: string) => boolean;
  send: (text: string) => void;
  signal: AbortSignal;
  /** Show or hide the suggestions of a field on the first screen. */
  suggest: (index: number, isShown: boolean) => void;
}

const setHeight = (field: Composer["field"], height: number) => {
  field.style.height = `${height}px`;
  if (field.parentElement) {
    field.parentElement.style.height = field.style.height;
  }
};
const fitHeight = (field: Composer["field"]) => {
  const { scrollHeight } = field;
  if (!field.value || scrollHeight < twoLines) {
    setHeight(field, lineHeight);
  } else {
    setHeight(field, scrollHeight < threeLines ? twoLines : threeLines);
  }
};

/** All places where a visitor can type a question. */
export const createMuseInputs = (
  { composers, picker, welcome }: MuseView,
  { counterFrom, isNewLayout }: MuseSettings,
  { hidesSuggestions, send, signal, suggest }: InputOptions
) => {
  const chat = composers.find(({ isChat }) => isChat);
  const count = (length = 0) => {
    const text =
      length > counterFrom
        ? `${Math.min(length, longestQuestion)}/${longestQuestion}`
        : "";
    for (const { counter } of composers) {
      counter.textContent = text;
    }
    const suggestions = welcome.list?.parentElement;
    if (suggestions) {
      suggestions.style.marginTop = text ? "23px" : "38px";
    }
  };
  const setAll = (text: string) => {
    for (const { field, isChat } of composers) {
      if (!isChat) {
        field.value = text;
      }
    }
  };
  const update = ({ field, isChat }: Composer) => {
    if (!isNewLayout) {
      fitHeight(field);
    }
    count(field.value.length);
    if (isNewLayout && !isChat) {
      setAll(field.value);
    }
  };
  const submit = ({ field, isChat }: Composer) => {
    const text = field.value;
    if (!isNewLayout) {
      for (const composer of composers) {
        setHeight(composer.field, lineHeight);
      }
    }
    if (text) {
      field.value = "";
      if (!isChat) {
        setAll("");
      }
      send(text);
    }
  };

  const connect = (composer: Composer, index: number) => {
    const { field, isChat, searchButton, sendButton } = composer;
    // The field loses its focus before a click arrives.
    for (const type of ["mousedown", "click"]) {
      sendButton.addEventListener(type, () => submit(composer));
    }
    searchButton.addEventListener("click", () => picker.click());
    field.addEventListener("input", () => update(composer));
    field.addEventListener("paste", (event) => {
      if (!(event instanceof ClipboardEvent)) {
        return;
      }
      event.preventDefault();
      const pasted = event.clipboardData?.getData("text") ?? "";
      field.value = `${field.value}${pasted.replaceAll(/[\r\n]+/gu, "")}`.slice(
        0,
        longestQuestion
      );
      update(composer);
    });
    const keepSuggestions = () => {
      if (!isChat) {
        suggest(index, !hidesSuggestions(field.value));
      }
    };
    field.addEventListener("keydown", (event) => {
      if (!(event instanceof KeyboardEvent)) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        submit(composer);
      } else if ((event.ctrlKey || event.metaKey) && event.key === "z") {
        event.preventDefault();
        field.value = "";
      }
      update(composer);
      later(signal, 0, keepSuggestions);
    });
    if (!isChat) {
      field.addEventListener("focus", () => suggest(index, true));
      field.addEventListener("focusout", () => suggest(index, false));
    }
  };
  for (const [index, composer] of composers.entries()) {
    connect(composer, index);
  }

  return {
    clear() {
      for (const { field } of composers) {
        field.value = "";
      }
    },
    /** Forget the count of characters. */
    clearCounters: () => count(),
    focusChat: () => chat?.field.focus(),
    /** Let the visitor write in the conversation, or not. */
    setEnabled(isEnabled: boolean) {
      if (chat) {
        for (const control of [
          chat.field,
          chat.searchButton,
          chat.sendButton,
        ]) {
          control.disabled = !isEnabled;
        }
      }
    },
  };
};
export type MuseInputs = ReturnType<typeof createMuseInputs>;
