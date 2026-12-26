import { textOf } from "@ownside/core/values";

import { answersOf } from "./embed-check.js";
import { createList, perQuestion } from "./embed-list.js";
import type { Part } from "./embed-parts.js";
import {
  caretAfter,
  countryOf,
  firstWithCode,
  flagOf,
  formatPhone,
  isDialCode,
  phoneOf,
} from "./embed-phones.js";
import {
  block,
  controlOf,
  decoded,
  focusOf,
  hiddenInput,
  isRightToLeft,
  keyOf,
  plain,
  styleText,
} from "./embed-shell.js";
import type { DrawField, FieldKit } from "./embed-shell.js";
import { countryChoices, dialCodeOf } from "./forms-countries.js";
import type { View } from "./forms-view.js";

/** Visitors often leave out the plus sign, or type the zeros that stand for it. */
const localLength = 9;
const writtenOut = (code: string, digits: string) =>
  code === "+1" && digits.length === 11 && digits.startsWith("1")
    ? `+${digits}`
    : code + digits;

interface KeptPhone {
  box: HTMLElement | undefined;
  /** The country that the visitor sees. There is none without a number. */
  country: string | undefined;
  input: HTMLInputElement | undefined;
  list: ReturnType<typeof createList>;
  text: string;
  /** The answer for which the text stands. */
  value: string | undefined;
}
/** A phone number, with the flag of its country. */
export const createPhone = ({ host, shell }: FieldKit): DrawField => {
  const { locale, state } = host;
  const { describedBy, fieldOf, idOf, problemOf } = shell;
  const kept = perQuestion((): KeptPhone => ({
    box: undefined,
    country: undefined,
    input: undefined,
    list: createList(host),
    text: "",
    value: undefined,
  }));
  const usualCountry = ({ source }: Part) => {
    const code = phoneOf(textOf(source.defaultValue) ?? "");
    const country = host.country().toUpperCase();
    return (
      (isDialCode(code) && firstWithCode(code)) ||
      (dialCodeOf(country) ? country : "US")
    );
  };
  return (part, answer) => {
    const own = kept(part.name);
    const { list } = own;
    const [value = ""] = answersOf(answer.value);
    if (value !== own.value) {
      const usual = usualCountry(part);
      own.value = value;
      if (value) {
        const phone = phoneOf(value.startsWith("+") ? value : `+${value}`);
        own.country = countryOf(phone) ?? own.country;
        own.text = formatPhone(phone, own.country);
      } else {
        own.country = usual;
        own.text = dialCodeOf(usual);
      }
    }
    const problem = problemOf(answer);
    const id = idOf(part);
    const isMirrored = isRightToLeft(locale);
    const write = (
      text: string,
      country: string | undefined,
      caret: number
    ) => {
      const phone = phoneOf(text);
      own.text = text;
      own.country = country;
      own.value = isDialCode(phone) ? "" : phone;
      if (own.value === value) {
        host.redraw();
      } else {
        state.set(part.name, own.value, "visitor");
      }
      own.input?.setSelectionRange(caret, caret);
    };
    const read = (event: Event) => {
      const control = controlOf(event);
      const typed = phoneOf(control.value).replace(/^00/u, "+");
      if (!typed) {
        write("", undefined, 0);
        return;
      }
      const local = typed.replace(/^0/u, "");
      if (!typed.startsWith("+") && local.length >= localLength) {
        const country = own.country ?? usualCountry(part);
        const text = formatPhone(
          writtenOut(dialCodeOf(country), local),
          country
        );
        write(text, country, text.length);
        return;
      }
      const phone = typed.startsWith("+") ? typed : `+${typed}`;
      const country = countryOf(phone) ?? own.country;
      const text = formatPhone(phone, country);
      const { selectionStart, value: shown } = control;
      const isAtEnd = selectionStart === null || selectionStart >= shown.length;
      const before = shown.slice(0, selectionStart ?? 0).replaceAll(/\D/gu, "");
      write(
        text,
        country,
        isAtEnd ? text.length : caretAfter(text, before.length)
      );
    };
    const toggle = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      list.toggle(own.box);
    };
    const flag: View = {
      ...plain(
        "PhoneInput__FlagAndCaret",
        [
          plain(
            "PhoneInput__FlagAndCaret__Flag",
            [flagOf(own.country ?? "")],
            { "aria-label": "flag", role: "img" },
            "span"
          ),
          plain("PhoneInput__FlagAndCaret__Caret", []),
        ],
        { tabindex: 0 }
      ),
      on: {
        click: toggle,
        keydown(event) {
          if (keyOf(event).key === "Enter") {
            toggle(event);
          }
        },
      },
    };
    const input: View = {
      ...block(
        "TextInput",
        {
          "aria-describedby": describedBy(part, problem),
          "aria-invalid": String(problem !== ""),
          "aria-labelledby": `${id}-label`,
          "aria-required": String(part.isRequired),
          autocomplete: "tel",
          id: `${id}-input`,
          inputmode: "tel",
          placeholder: decoded(
            (part.isRequired ? "*" : "") +
              (textOf(part.source.placeholder) ?? "")
          ),
          style: styleText(part.source.inputStyle),
          type: "tel",
        },
        [],
        "input"
      ),
      key: "input",
      mounted(element) {
        // SAFETY: This view creates an input.
        own.input = element as HTMLInputElement;
      },
      on: {
        input: read,
        keydown(event) {
          const { key } = keyOf(event);
          if (key === "ArrowDown" || key === "ArrowUp") {
            event.preventDefault();
            list.open(own.box);
          } else if (key === "Escape") {
            list.close();
          }
        },
      },
      value: own.text,
    };
    return fieldOf("PhoneField", part, problem, {
      control: {
        ...block(
          "PhoneInput",
          {
            class: `hsfc-PhoneInput${isMirrored ? " hsfc-PhoneInput--rtl" : ""}`,
          },
          [
            flag,
            input,
            hiddenInput(isDialCode(value) ? "" : value, { name: part.name }),
            list.draw({
              choose(country) {
                const code = dialCodeOf(country);
                const before = dialCodeOf(own.country ?? "");
                const phone = phoneOf(own.text);
                const rest = phone.startsWith(before)
                  ? phone.slice(before.length)
                  : phone;
                const text = formatPhone(code + rest, country);
                list.close();
                write(text, country, text.length);
                own.input?.focus();
              },
              isSearchable: true,
              items: countryChoices().map(({ label, value: country }) => ({
                label: `${flagOf(country)} ${label} ${dialCodeOf(country)}`,
                value: country,
              })),
              selected: own.country,
            }),
          ]
        ),
        mounted(element) {
          own.box = element;
        },
      },
      label: shell.labelOf(part),
      on: focusOf(host, part, list.close),
    });
  };
};
