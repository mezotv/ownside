import { textOf } from "@ownside/core/values";

import { createCalendar } from "./embed-calendar.js";
import { answersOf } from "./embed-check.js";
import type { EmbedDays } from "./embed-check.js";
import { createDateFormat } from "./embed-dates.js";
import type { DateEdit } from "./embed-dates.js";
import { perQuestion } from "./embed-list.js";
import { wholeNumberOf } from "./embed-numbers.js";
import type { Part } from "./embed-parts.js";
import {
  block,
  controlOf,
  hiddenInput,
  keyOf,
  plain,
  styleText,
} from "./embed-shell.js";
import type { DrawField, FieldKit } from "./embed-shell.js";
import type { Answer } from "./embed-values.js";
import type { View } from "./forms-view.js";

/** Where the calendar would be, in an account that does not have it yet. */
const calendarPlace: View = {
  attributes: { "data-hsfc-id": "DatePickerField", style: "display: none;" },
  key: "calendar",
  tag: "div",
};
const isoDay = (time: number | undefined) =>
  time === undefined ? undefined : new Date(time).toISOString().slice(0, 10);
const timeOf = (value: string) => {
  const time = wholeNumberOf(value);
  return Number.isNaN(time) ? undefined : time;
};
/** Phones and tablets have better calendars of their own. */
const prefersNative = () =>
  matchMedia("(pointer: coarse)").matches ||
  (navigator.maxTouchPoints > 0 &&
    /Mobi|Android|iPhone/iu.test(navigator.userAgent));

export interface DateHost {
  /** The days that a question accepts. Nothing means that they are not known yet. */
  daysOf: (name: string) => EmbedDays | null | undefined;
  hasCalendar: () => boolean;
}
interface KeptDate {
  calendar: ReturnType<typeof createCalendar>;
  field: HTMLElement | undefined;
  input: HTMLInputElement | undefined;
  /** The visitor works on the date, so its problem can wait. */
  isBusy: boolean;
  isReturning: boolean;
  text: string;
  value: string | undefined;
}
/** A date, which visitors type or choose from a calendar. */
export const createDate = (
  { host, shell }: FieldKit,
  { daysOf, hasCalendar }: DateHost
): DrawField => {
  const { state, text } = host;
  const { describedBy, fieldOf, idOf, problemOf } = shell;
  const isNative = prefersNative();
  const kept = perQuestion((): KeptDate => ({
    calendar: createCalendar(host),
    field: undefined,
    input: undefined,
    isBusy: false,
    isReturning: false,
    text: "",
    value: undefined,
  }));
  const native = (part: Part, answer: Answer): View => {
    const problem = problemOf(answer);
    const [value = ""] = answersOf(answer.value);
    const days = daysOf(part.name);
    return fieldOf("DateField", part, problem, {
      control: {
        attributes: { class: "hsfc-TextInput" },
        children: [
          {
            ...block(
              "DateInput",
              {
                "aria-describedby": describedBy(part, problem),
                "aria-invalid": String(problem !== ""),
                "aria-labelledby": `${idOf(part)}-label`,
                class: "hsfc-NativeDateInput__input",
                id: `${idOf(part)}-input`,
                max: isoDay(days?.until),
                min: isoDay(days?.from),
                required: part.isRequired,
                style: styleText(part.source.inputStyle),
                type: "date",
              },
              [],
              "input"
            ),
            on: {
              blur: () => state.blur(part.name),
              focus: () => state.focus(part.name),
              input: (event) =>
                state.set(
                  part.name,
                  String(Date.parse(controlOf(event).value)),
                  "visitor"
                ),
            },
            value: isoDay(timeOf(value)) ?? "",
          },
          hiddenInput(value, { name: part.name }),
        ],
        key: "control",
        tag: "div",
      },
    });
  };
  const masked: DrawField = (part, answer) => {
    const own = kept(part.name);
    const { calendar } = own;
    const { name, source } = part;
    const format = createDateFormat(
      textOf(source.format) || undefined,
      textOf(source.separator) || undefined
    );
    const [value = ""] = answersOf(answer.value);
    const days = daysOf(name);
    const withCalendar = hasCalendar() && days !== undefined;
    if (value !== own.value) {
      const time = timeOf(value);
      own.value = value;
      own.text = time === undefined ? format.template : format.show(time);
      if (time !== undefined) {
        calendar.turnTo(time);
      }
    }
    const isQuiet = own.isBusy && withCalendar;
    const problem = isQuiet ? "" : problemOf(answer);
    const id = idOf(part);
    const isWithin = (target: EventTarget | null) => {
      const root = own.field?.parentElement;
      // SAFETY: The focus only moves between the nodes of a page.
      return Boolean(root?.contains(target as Node | null));
    };
    const write = ({ caret, text: next }: DateEdit) => {
      const time = timeOf(format.valueOf(next));
      own.text = next;
      own.value = format.valueOf(next);
      if (time !== undefined) {
        calendar.turnTo(time);
      }
      if (own.value === value) {
        host.redraw();
      } else {
        state.set(name, own.value, "visitor");
      }
      own.input?.setSelectionRange(caret, caret);
    };
    const editOf = (event: Event) => {
      const { selectionEnd, selectionStart } = controlOf(event);
      const start = selectionStart ?? format.template.length;
      return { end: selectionEnd ?? start, start };
    };
    const show = () => {
      if (withCalendar && !own.isReturning) {
        own.isBusy = true;
        calendar.open(own.field);
      }
    };
    const leave = (event: Event) => {
      // SAFETY: Only the listeners of `focusout` call this.
      const { relatedTarget } = event as FocusEvent;
      if (relatedTarget && !isWithin(relatedTarget)) {
        calendar.close();
        own.isBusy = false;
        host.redraw();
      }
    };
    const goBack = () => {
      own.isReturning = true;
      calendar.close();
      own.input?.focus();
      own.isReturning = false;
      own.isBusy = false;
      host.redraw();
    };
    const input: View = {
      ...block(
        "DateInput",
        {
          "aria-describedby":
            [describedBy(part, problem), withCalendar && `${id}-keyboard-hint`]
              .filter(Boolean)
              .join(" ") || undefined,
          "aria-invalid": String(problem !== ""),
          "aria-labelledby": `${id}-label`,
          class: `hsfc-TextInput hsfc-DateInput${own.text === format.template ? " hsfc-DateInput--placeholder" : ""}`,
          id: `${id}-input`,
          inputmode: "numeric",
          pattern: "[0-9]*",
          placeholder: format.template,
          required: part.isRequired,
          style: styleText(source.inputStyle),
          type: "text",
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
        beforeinput(event) {
          // SAFETY: Only input events have this name.
          const { data, dataTransfer, inputType } = event as InputEvent;
          const { end, start } = editOf(event);
          event.preventDefault();
          const rest = {
            caret: start,
            text: format.erase(own.text, start, end),
          };
          if (inputType.startsWith("insert")) {
            write(
              format.type(rest, data ?? dataTransfer?.getData("text") ?? "")
            );
          } else if (start !== end) {
            write(rest);
          } else if (inputType.startsWith("delete")) {
            write(
              format.eraseOne(rest, inputType.endsWith("Forward") ? 1 : -1)
            );
          }
        },
        blur(event) {
          const next = format.finish(own.text);
          if (next !== own.text) {
            write({ caret: next.length, text: next });
          }
          state.blur(name);
          leave(event);
        },
        click: show,
        focus() {
          state.focus(name);
          show();
        },
        // Tools that fill in forms change the text at once.
        input(event) {
          write(
            format.type(
              { caret: 0, text: format.template },
              controlOf(event).value
            )
          );
        },
        keydown(event) {
          const { altKey, key, shiftKey } = keyOf(event);
          const { start } = editOf(event);
          const edit = { caret: start, text: own.text };
          if (withCalendar && key === "Enter" && calendar.isOpen) {
            calendar.close();
            own.isBusy = false;
            host.redraw();
          } else if (withCalendar && key === "Escape" && calendar.isOpen) {
            event.preventDefault();
            goBack();
          } else if (
            withCalendar &&
            key === "ArrowDown" &&
            (calendar.isOpen || altKey)
          ) {
            event.preventDefault();
            show();
            calendar.enter();
          } else if (key === "Tab") {
            const next = format.jump(edit, shiftKey);
            if (next) {
              event.preventDefault();
              write(next);
            }
          } else if (key === "ArrowUp" || key === "ArrowDown") {
            event.preventDefault();
            write(format.step(edit, key === "ArrowUp" ? 1 : -1));
          }
        },
      },
      value: own.text,
    };
    const drawn = fieldOf("DateField", part, problem, { control: input });
    const [label, description, control, footer, error, info] =
      drawn.children ?? [];
    const field: View = {
      ...drawn,
      children: [
        label,
        description,
        control,
        hiddenInput(value, { name }),
        withCalendar &&
          plain(
            "ScreenReaderOnly",
            [
              text("DATE_PICKER_KEYBOARD_HINT") ||
                "Press the Down Arrow key to choose a date from the calendar.",
            ],
            { id: `${id}-keyboard-hint` },
            "span"
          ),
        footer,
        error,
        info,
      ],
      mounted(element) {
        own.field = element;
      },
    };
    if (!withCalendar) {
      return [field, calendarPlace];
    }
    return {
      attributes: {
        "data-hsfc-id": "DatePickerField",
        style: "display: block;",
      },
      children: [
        field,
        calendar.draw({
          choose(time) {
            own.value = String(time);
            own.text = format.show(time);
            state.set(name, own.value, "visitor");
            goBack();
          },
          days: days ?? undefined,
          id: `${id}-calendar`,
          leave: goBack,
          on: { focusout: leave },
          selected: timeOf(value),
        }),
      ],
      key: id,
      tag: "div",
    };
  };
  return isNative ? native : masked;
};
