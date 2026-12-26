import { listOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { answersOf } from "./embed-check.js";
import { numberOf } from "./embed-numbers.js";
import type { Part } from "./embed-parts.js";
import {
  block,
  controlOf,
  decoded,
  hiddenInput,
  keyOf,
  plain,
  styleText,
} from "./embed-shell.js";
import type { Attributes, DrawField, FieldKit } from "./embed-shell.js";
import type { View } from "./forms-view.js";

const autocomplete = new Map([
  ["0-1/address", "address-line1"],
  ["0-1/city", "address-level2"],
  ["0-1/company", "organization"],
  ["0-1/country", "country-name"],
  ["0-1/fax", "fax"],
  ["0-1/firstname", "given-name"],
  ["0-1/jobtitle", "organization-title"],
  ["0-1/lastname", "family-name"],
  ["0-1/salutation", "honorific-prefix"],
  ["0-1/state", "address-level1"],
  ["0-1/zip", "postal-code"],
]);
/** The text in an empty field. It tells what a missing label would. */
export const hintOf = ({ isRequired, label, source }: Part) =>
  decoded(textOf(source.placeholder) ?? "") + (!label && isRequired ? "*" : "");

/** Visitors rarely type the start of an address. */
const completeUrl = (value: string, before: string) =>
  value.length > before.length &&
  !value.startsWith("https://") &&
  !"https://".startsWith(value.toLowerCase())
    ? `https://${value}`
    : value;

const separators = /[.,]/u;
const partialNumber = /^-?\d*[.,]?\d*$/u;
const isTypable = (event: KeyboardEvent) =>
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  event.key.length > 1 ||
  /^[\d.,-]$/u.test(event.key);
/** The next whole number. Going down from a fraction only leaves it out. */
const stepNumber = (value: string, move: -1 | 1) => {
  const [whole = "", fraction = ""] = value.replace(separators, ".").split(".");
  const start = numberOf(whole || "0");
  const next = start + (move === -1 && fraction ? 0 : move);
  return Number.isSafeInteger(next) ? String(next) : value;
};

/** One check box with its texts, as fields and as questions about consent. */
export const checkboxView = (
  { fieldOf, describedBy, idOf, labelOf, noteOf }: FieldKit["shell"],
  part: Part,
  {
    attributes,
    isChecked,
    on,
    problem,
  }: {
    attributes: Attributes;
    isChecked: boolean;
    on: NonNullable<View["on"]>;
    problem: string;
  }
): View => {
  const box: View = {
    ...block(
      "CheckboxInput",
      {
        "aria-describedby": describedBy(part, problem),
        "aria-invalid": String(problem !== ""),
        "aria-labelledby": `${idOf(part)}-label`,
        "aria-required": String(part.isRequired),
        id: `${idOf(part)}-input`,
        name: part.name,
        style: styleText(part.source.inputStyle),
        type: "checkbox",
        ...attributes,
      },
      [],
      "input"
    ),
    checked: isChecked,
    on,
  };
  const { description: _, ...source } = part.source;
  const drawn = fieldOf("CheckboxField", { ...part, source }, problem, {
    control: undefined,
    label: labelOf(part, { before: box, marksWithoutText: true }),
  });
  // The description of a check box stands before it.
  return {
    ...drawn,
    children: [noteOf(part, "description"), ...(drawn.children ?? [])],
  };
};

const textInput = (attributes: Attributes, more: Partial<View>): View => ({
  ...block("TextInput", attributes, [], "input"),
  key: "input",
  ...more,
});
/** Fields that need nothing but the controls of the browser. */
export const createFields = ({ host, shell }: FieldKit) => {
  const { state } = host;
  const { describedBy, fieldOf, idOf, labelOf, problemOf } = shell;
  /** Numbers as the visitor typed them, with a comma for example. */
  const typed = new Map<string, string>();

  const watch = ({ name }: Part): NonNullable<View["on"]> => ({
    blur: () => state.blur(name),
    focus: () => state.focus(name),
  });
  const write = ({ name }: Part, value: Value) =>
    state.set(name, value, "visitor");
  const stateOf = (part: Part, problem: string): Attributes => ({
    "aria-invalid": String(problem !== ""),
    "aria-labelledby": `${idOf(part)}-label`,
    "aria-required": String(part.isRequired),
    id: `${idOf(part)}-input`,
    style: styleText(part.source.inputStyle),
  });
  /** Some fields name every text that belongs to them. */
  const describedByAll = (part: Part, problem: string, hasInfo = false) =>
    [
      problem && "error",
      part.source.description && "description",
      hasInfo && "info",
    ]
      .filter(Boolean)
      .map((name) => `${idOf(part)}-${name}`)
      .join(" ");

  const text: DrawField = (part, answer) => {
    const problem = problemOf(answer);
    const isArea = part.kind === "textarea";
    const [value = ""] = answersOf(answer.value);
    return fieldOf(isArea ? "TextareaField" : "TextField", part, problem, {
      control: {
        ...block(
          isArea ? "TextareaInput" : "TextInput",
          {
            ...stateOf(part, problem),
            "aria-describedby": describedBy(part, problem),
            autocomplete: autocomplete.get(part.name),
            inputmode: isArea ? "text" : undefined,
            name: part.name,
            placeholder: hintOf(part),
            required: !isArea && part.isRequired,
            type: isArea ? undefined : "text",
          },
          isArea ? [value] : [],
          isArea ? "textarea" : "input"
        ),
        key: "input",
        on: {
          ...watch(part),
          input: (event) => write(part, controlOf(event).value),
        },
        value,
      },
    });
  };
  const email: DrawField = (part, answer) => {
    const problem = problemOf(answer);
    const info = host.emailInfo();
    return fieldOf("EmailField", part, problem, {
      control: textInput(
        {
          ...stateOf(part, problem),
          "aria-describedby": describedByAll(part, problem, Boolean(info)),
          autocomplete: "email",
          inputmode: "email",
          name: part.name,
          placeholder: hintOf(part),
          type: "email",
        },
        {
          on: {
            ...watch(part),
            input: (event) => write(part, controlOf(event).value),
          },
          value: answersOf(answer.value)[0] ?? "",
        }
      ),
      info,
    });
  };
  const url: DrawField = (part, answer) => {
    const problem = problemOf(answer);
    const [value = ""] = answersOf(answer.value);
    return fieldOf("URLField", part, problem, {
      control: textInput(
        {
          ...stateOf(part, problem),
          "aria-describedby": describedByAll(part, problem),
          autocomplete: "url",
          inputmode: "url",
          name: part.name,
          placeholder: hintOf(part),
          type: "url",
        },
        {
          on: {
            ...watch(part),
            input: (event) =>
              write(
                part,
                completeUrl(
                  controlOf(event).value,
                  String(state.answers.get(part.name)?.value ?? "")
                )
              ),
          },
          value,
        }
      ),
    });
  };
  const number: DrawField = (part, answer) => {
    const problem = problemOf(answer);
    const [value = ""] = answersOf(answer.value);
    const info = value.includes(".")
      ? host.text("NUMBER_DECIMAL_INFO") || "NUMBER_DECIMAL_INFO"
      : undefined;
    const own = typed.get(part.name) ?? value;
    const shown = own.replace(separators, ".") === value ? own : value;
    const accept = (next: string) => {
      typed.set(part.name, next);
      write(part, next.replace(separators, "."));
    };
    return fieldOf("NumberField", part, problem, {
      control: block("NumberInput", {}, [
        textInput(
          {
            ...stateOf(part, problem),
            "aria-describedby": describedByAll(part, problem, Boolean(info)),
            inputmode: "decimal",
            placeholder: hintOf(part),
            type: "text",
          },
          {
            on: {
              ...watch(part),
              input(event) {
                const { value: next } = controlOf(event);
                if (partialNumber.test(next)) {
                  accept(next);
                } else {
                  host.redraw();
                }
              },
              keydown(event) {
                const press = keyOf(event);
                if (!isTypable(press)) {
                  press.preventDefault();
                }
                if (press.key === "ArrowUp" || press.key === "ArrowDown") {
                  accept(stepNumber(shown, press.key === "ArrowUp" ? 1 : -1));
                }
              },
            },
            value: shown,
          }
        ),
        hiddenInput(value, { name: part.name }),
      ]),
      info,
    });
  };

  const choiceOf = (
    part: Part,
    index: number,
    { isChosen, name }: { isChosen: boolean; name: string },
    choose: (value: string, isChecked: boolean) => void
  ): View | undefined => {
    const option = part.options[index];
    const labelId = `${idOf(part)}-label-${index}`;
    return (
      option && {
        children: [
          block(
            "FieldLabel",
            { id: labelId, style: styleText(part.source.inputLabelStyle) },
            [
              {
                ...block(
                  name,
                  {
                    "aria-labelledby": labelId,
                    "aria-required": String(part.isRequired),
                    id: `${idOf(part)}-input-${index}`,
                    name: part.name,
                    style: styleText(part.source.inputStyle),
                    type: name === "RadioInput" ? "radio" : "checkbox",
                    value: option.value,
                  },
                  [],
                  "input"
                ),
                checked: isChosen,
                on: {
                  ...watch(part),
                  change: (event) =>
                    choose(option.value, controlOf(event).checked),
                },
              },
              shell.textOfLabel(option.label, false),
            ],
            "label"
          ),
        ],
        key: String(index),
        tag: "div",
      }
    );
  };
  const group =
    (kind: "Checkbox" | "Radio"): DrawField =>
    (part, answer) => {
      const problem = problemOf(answer);
      const chosen = new Set(listOf(answer.value).map(String));
      const isMany = kind === "Checkbox";
      return fieldOf(`${kind}FieldGroup`, part, problem, {
        control: plain(
          `${kind}FieldGroup__Options`,
          part.options.map(({ value }, index) =>
            choiceOf(
              part,
              index,
              {
                isChosen: isMany ? chosen.has(value) : answer.value === value,
                name: `${kind}Input`,
              },
              (own, isChecked) => {
                const others = listOf(
                  state.answers.get(part.name)?.value
                ).filter((item) => item !== own);
                write(
                  part,
                  isMany ? [...others, ...(isChecked ? [own] : [])] : own
                );
              }
            )
          ),
          {
            // The original does not tell the group about a problem or a description.
            "aria-invalid": "false",
            "aria-labelledby": `${idOf(part)}-label`,
            role: "group",
            style: styleText(part.source.inputsContainerStyle),
          }
        ),
        label: labelOf(part, { isGroup: true }),
      });
    };
  const single: DrawField = (part, answer) => {
    const problem = problemOf(answer);
    const isChecked = answer.value === true;
    return checkboxView(shell, part, {
      attributes: { value: String(isChecked) },
      isChecked,
      on: {
        ...watch(part),
        change: (event) => write(part, controlOf(event).checked),
      },
      problem,
    });
  };
  const file: DrawField = (part, answer) => {
    const problem = problemOf(answer);
    const [value = ""] = answersOf(answer.value);
    const isUploaded = value !== "" && value !== "-";
    const info = host.uploadInfo(part.name);
    return fieldOf("FileField", part, problem, {
      control: [
        hiddenInput(value, { name: isUploaded ? part.name : undefined }),
        {
          ...block(
            "FileInput",
            {
              ...stateOf(part, problem),
              "aria-describedby": describedBy(part, problem),
              multiple: part.source.allowMultipleFiles === true,
              name: isUploaded ? undefined : part.name,
              size: 30,
              type: "file",
            },
            [],
            "input"
          ),
          on: {
            ...watch(part),
            change(event) {
              const control = controlOf(event);
              host.upload(part.name, [...(control.files ?? [])]);
              control.blur();
            },
          },
        },
      ],
      info: info || undefined,
    });
  };
  const hidden: DrawField = (part, answer) =>
    hiddenInput(answersOf(answer.value).join(";"), {
      "data-hsfc-id": "HiddenField",
      id: idOf(part),
      name: part.name,
    });
  return {
    email,
    file,
    hidden,
    multipleCheckbox: group("Checkbox"),
    number,
    radioSelect: group("Radio"),
    singleCheckbox: single,
    text,
    textarea: text,
    url,
  };
};
