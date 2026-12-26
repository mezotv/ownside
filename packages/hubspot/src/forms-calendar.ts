import type { FormTexts } from "./forms-texts.js";
import type { View } from "./forms-view.js";

const reach = 100;
const steps = new Map([
  ["ArrowDown", 7],
  ["ArrowLeft", -1],
  ["ArrowRight", 1],
  ["ArrowUp", -7],
]);
/** Days are UTC dates, so that no time zone moves them. */
const dayAt = (year: number, month: number, date: number) =>
  new Date(Date.UTC(year, month, date));
const textOfDay = (day: Date) => day.toISOString().slice(0, 10);
const today = () => {
  const now = new Date();
  return dayAt(now.getFullYear(), now.getMonth(), now.getDate());
};
const readDay = (value: string) => {
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? today() : day;
};
/** Show a date in the account's format, such as `DD-MM-YYYY` with `.` between. */
export const formatDay = (
  value: string,
  format = "YYYY-MM-DD",
  separator = "/"
) => {
  const [year = "", month = "", date = ""] = value.split("-");
  return value
    ? format
        .replace("YYYY", year)
        .replace("MM", month)
        .replace("DD", date)
        .replaceAll("-", separator)
    : "";
};
/** The browser's names for months and days. The page may replace them. */
const namesOf = ({ locale, ownText }: FormTexts) => {
  const [language = "en"] = Intl.getCanonicalLocales(
    /^[a-z]{2,3}(?:-[a-z]{2})?$/iu.test(locale) ? locale : "en"
  );
  const english = new Intl.DateTimeFormat("en", {
    month: "long",
    timeZone: "UTC",
    weekday: "long",
  });
  const nameIn = (part: "month" | "weekday", day: Date, suffix = "") => {
    const key = english
      .formatToParts(day)
      .find(({ type }) => type === part)
      ?.value.toLowerCase();
    return (
      ownText(`pikaday.${key}${suffix}`) ??
      new Intl.DateTimeFormat(language, {
        [part]: suffix ? "short" : "long",
        timeZone: "UTC",
      }).format(day)
    );
  };
  return {
    // The first of January 2023 was a Sunday.
    days: Array.from({ length: 7 }, (_, index) => {
      const day = dayAt(2023, 0, index + 1);
      return {
        long: nameIn("weekday", day),
        short: nameIn("weekday", day, "Short"),
      };
    }),
    months: Array.from({ length: 12 }, (_, index) =>
      nameIn("month", dayAt(2023, index, 1))
    ),
  };
};

const select = (
  kind: "month" | "year",
  {
    chosen,
    current,
    options,
  }: {
    chosen: (value: number) => void;
    current: number;
    options: readonly { label: string; value: number }[];
  }
): View => ({
  attributes: { class: "pika-label" },
  children: [
    options.find(({ value }) => value === current)?.label,
    {
      attributes: {
        class: `pika-select pika-select-${kind}`,
        tabindex: "-1",
      },
      children: options.map(({ label, value }) => ({
        attributes: { value },
        children: [label],
        key: String(value),
        tag: "option",
      })),
      on: {
        change: ({ target }) =>
          // SAFETY: Only this list has the listener.
          chosen(Number((target as HTMLSelectElement).value)),
      },
      tag: "select",
      value: String(current),
    },
  ],
  key: kind,
  tag: "div",
});
export interface CalendarHost {
  /** The visitor chose a day, or none. */
  choose: (value: string) => void;
  close: () => void;
  redraw: () => void;
  texts: FormTexts;
}
/** The calendar of a date field. It keeps HubSpot's class names for page CSS. */
export const createCalendar = ({
  choose,
  close,
  redraw,
  texts,
}: CalendarHost) => {
  const { days, months } = namesOf(texts);
  let shown: Date | undefined;
  const show = (year: number, month: number) => {
    shown = dayAt(year, month, 1);
    redraw();
  };
  const cell = (day: Date, chosen: string): View => {
    const text = textOfDay(day);
    const isChosen = text === chosen;
    return {
      attributes: {
        "aria-selected": String(isChosen),
        class:
          [text === textOfDay(today()) && "is-today", isChosen && "is-selected"]
            .filter(Boolean)
            .join(" ") || undefined,
        "data-day": day.getUTCDate(),
      },
      children: [
        {
          attributes: {
            class: "pika-button pika-day",
            tabindex: "-1",
            type: "button",
          },
          children: [String(day.getUTCDate())],
          on: { click: () => choose(text) },
          tag: "button",
        },
      ],
      key: text,
      tag: "td",
    };
  };
  const weeks = (year: number, month: number, chosen: string) => {
    const before = dayAt(year, month, 1).getUTCDay();
    const count = dayAt(year, month + 1, 0).getUTCDate();
    return Array.from(
      { length: Math.ceil((before + count) / 7) },
      (_, week): View => ({
        children: Array.from({ length: 7 }, (_day, index): View => {
          const date = week * 7 + index - before + 1;
          return date < 1 || date > count
            ? {
                attributes: { class: "is-empty" },
                key: String(index),
                tag: "td",
              }
            : cell(dayAt(year, month, date), chosen);
        }),
        key: String(week),
        tag: "tr",
      })
    );
  };
  const arrow = (kind: "next" | "prev", label: string, move: number): View => ({
    attributes: {
      "aria-label": label,
      class: `pika-${kind}`,
      tabindex: "-1",
      type: "button",
    },
    children: [kind === "next" ? "›" : "‹"],
    key: kind,
    on: {
      click: () => {
        const from = shown ?? today();
        show(from.getUTCFullYear(), from.getUTCMonth() + move);
      },
    },
    tag: "button",
  });
  return {
    /** Keys act while the field has the focus. */
    press(event: KeyboardEvent, value: string) {
      const step = steps.get(event.key);
      if (event.key === "Tab" || event.key === "Escape") {
        close();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        choose("");
        close();
      } else if (step) {
        event.preventDefault();
        const day = readDay(value);
        day.setUTCDate(day.getUTCDate() + step);
        shown = day;
        choose(textOfDay(day));
      }
    },
    reset() {
      shown = undefined;
    },
    view(value: string, isOpen: boolean): View {
      const month = shown ?? readDay(value);
      const year = month.getUTCFullYear();
      const index = month.getUTCMonth();
      const thisYear = today().getUTCFullYear();
      return {
        attributes: {
          class: `pika-single fn-date-picker${isOpen ? "" : " is-hidden"} is-bound`,
        },
        children: isOpen
          ? [
              {
                attributes: { class: "pika-lendar" },
                children: [
                  {
                    attributes: { class: "pika-title" },
                    children: [
                      select("month", {
                        chosen: (next) => show(year, next),
                        current: index,
                        options: months.map((label, value_) => ({
                          label,
                          value: value_,
                        })),
                      }),
                      select("year", {
                        chosen: (next) => show(next, index),
                        current: year,
                        options: Array.from(
                          { length: 2 * reach + 1 },
                          (_, offset) => ({
                            label: String(thisYear - reach + offset),
                            value: thisYear - reach + offset,
                          })
                        ),
                      }),
                      arrow(
                        "prev",
                        texts.ownText("pikaday.previousMonth") ?? "‹",
                        -1
                      ),
                      arrow(
                        "next",
                        texts.ownText("pikaday.nextMonth") ?? "›",
                        1
                      ),
                    ],
                    tag: "div",
                  },
                  {
                    attributes: {
                      class: "pika-table",
                      role: "grid",
                    },
                    children: [
                      {
                        children: [
                          {
                            children: days.map(({ long, short }) => ({
                              attributes: { scope: "col" },
                              children: [
                                {
                                  attributes: { title: long },
                                  children: [short],
                                  tag: "abbr",
                                },
                              ],
                              key: long,
                              tag: "th",
                            })),
                            tag: "tr",
                          },
                        ],
                        tag: "thead",
                      },
                      {
                        children: weeks(year, index, value),
                        tag: "tbody",
                      },
                    ],
                    tag: "table",
                  },
                ],
                tag: "div",
              },
            ]
          : [],
        on: {
          // The field keeps the focus, except while a list is open.
          mousedown: (event) => {
            // SAFETY: Presses in the calendar start at one of its elements.
            const target = event.target as Element;
            if (!target.classList.contains("pika-select")) {
              event.preventDefault();
            }
          },
        },
        tag: "div",
      };
    },
  };
};
export type Calendar = ReturnType<typeof createCalendar>;
