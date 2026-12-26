import { answersOf } from "./embed-check.js";
import { hintOf } from "./embed-fields.js";
import { createList, perQuestion } from "./embed-list.js";
import {
  block,
  decoded,
  focusOf,
  hiddenInput,
  isRightToLeft,
  keyOf,
  plain,
  styleText,
} from "./embed-shell.js";
import type { DrawField, FieldKit } from "./embed-shell.js";
import type { View } from "./forms-view.js";

interface KeptDropdown {
  control: HTMLElement | undefined;
  list: ReturnType<typeof createList>;
}
/** A question with a list of answers, of which the visitor chooses one. */
export const createDropdown = ({ host, shell }: FieldKit): DrawField => {
  const { locale, state } = host;
  const { describedBy, fieldOf, idOf, problemOf } = shell;
  const kept = perQuestion((): KeptDropdown => ({
    control: undefined,
    list: createList(host),
  }));
  return (part, answer) => {
    const own = kept(part.name);
    const { list } = own;
    const problem = problemOf(answer);
    const id = idOf(part);
    const [wanted] = answersOf(answer.value);
    const items = part.options.map(({ label, value }) => ({
      label: decoded(label),
      value,
    }));
    const chosen = items.find(({ value }) => value === wanted);
    const isMirrored = isRightToLeft(locale);
    const toggle = () => list.toggle(own.control);
    const button: View = {
      ...block(
        "TextInput",
        {
          "aria-controls": `${id}-listbox`,
          "aria-describedby": describedBy(part, problem),
          "aria-expanded": String(list.isOpen),
          "aria-haspopup": "listbox",
          "aria-invalid": String(problem !== ""),
          "aria-labelledby": `${id}-label`,
          "aria-required": String(part.isRequired),
          autocomplete: "off",
          class: `hsfc-TextInput hsfc-TextInput--button${isMirrored ? " hsfc-TextInput--rtl" : ""}`,
          id: `${id}-input`,
          placeholder: hintOf(part),
          readonly: true,
          role: "combobox",
          style: styleText(part.source.inputStyle),
          type: "text",
        },
        [],
        "input"
      ),
      key: "input",
      mounted(element) {
        own.control = element;
      },
      on: {
        click: toggle,
        keydown(event) {
          const { key } = keyOf(event);
          if (key === "ArrowDown" || key === "ArrowUp") {
            event.preventDefault();
            list.open(own.control);
          } else if (key === "Escape") {
            list.close();
          }
        },
      },
      value: chosen?.label ?? "",
    };
    const caret: View = {
      ...plain("DropdownInput__Caret", [{ key: "arrow", tag: "span" }], {
        "aria-hidden": "true",
        class: `hsfc-DropdownInput__Caret${isMirrored ? " hsfc-DropdownInput__Caret--rtl" : ""}`,
      }),
      on: {
        click(event) {
          event.preventDefault();
          event.stopPropagation();
          toggle();
        },
      },
    };
    return fieldOf("DropdownField", part, problem, {
      control: block("DropdownInput", {}, [
        button,
        hiddenInput(chosen?.value ?? "", {
          "aria-hidden": "true",
          name: part.name,
          tabindex: -1,
        }),
        caret,
        list.draw({
          choose(value) {
            state.set(part.name, value, "visitor");
            list.close();
            own.control?.focus();
          },
          id: `${id}-listbox`,
          isSearchable: part.source.showDropdownSearch !== false,
          items,
          selected: chosen?.value,
        }),
      ]),
      on: focusOf(host, part, list.close),
    });
  };
};
