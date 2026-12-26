import type { EmbedDays } from "./embed-check.js";
import {
  block,
  controlOf,
  htmlOf,
  isRightToLeft,
  keyOf,
  languageOf,
  plain,
} from "./embed-shell.js";
import type { ViewHost } from "./embed-shell.js";
import type { View, ViewChild } from "./forms-view.js";

const dayLength = 86_400_000;
const weeksShown = 6;
const yearsShown = 100;
const edge = 8;
const reserve = 30;
interface Weeks {
  firstDay?: number;
}

const languageFor = (locale: string) => {
  const language = languageOf(locale);
  return language && Intl.DateTimeFormat.supportedLocalesOf(language).length > 0
    ? language
    : "en";
};
/** The day with which weeks start, counted from Sunday. */
const weekStartOf = (language: string) => {
  // SAFETY: Browsers offer the weeks of a language in one of these two ways.
  const locale = new Intl.Locale(language) as Intl.Locale & {
    getWeekInfo?: () => Weeks;
    weekInfo?: Weeks;
  };
  const { firstDay = 7 } = locale.getWeekInfo?.() ?? locale.weekInfo ?? {};
  return firstDay % 7;
};
const monthOf = (time: number) => {
  const date = new Date(time);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};
const startOfMonth = (month: number) =>
  Date.UTC(Math.floor(month / 12), month % 12);
const isoOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const weekdayOf = (time: number) => new Date(time).getUTCDay();
const today = () => Math.floor(Date.now() / dayLength) * dayLength;
/** The same day of another month, or the last one of a shorter month. */
const moveMonths = (time: number, count: number) => {
  const month = monthOf(time) + count;
  const last = new Date(startOfMonth(month + 1) - dayLength).getUTCDate();
  const date = Math.min(new Date(time).getUTCDate(), last);
  return startOfMonth(month) + (date - 1) * dayLength;
};
const plurals = new Intl.PluralRules("en", { type: "ordinal" });
const endings = new Map([
  ["few", "rd"],
  ["one", "st"],
  ["two", "nd"],
]);
const english = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en", { timeZone: "UTC", ...options });
const spoken = {
  day: english({ month: "long", weekday: "long" }),
  month: english({ month: "long", year: "numeric" }),
  weekday: english({ weekday: "long" }),
};
/** HubSpot names the days in English for screen readers, whatever the language. */
const nameOfDay = (time: number, isSelected: boolean) => {
  const parts = Object.fromEntries(
    spoken.day.formatToParts(time).map(({ type, value }) => [type, value])
  );
  const date = new Date(time).getUTCDate();
  const name = `${parts.weekday}, ${parts.month} ${date}${endings.get(plurals.select(date)) ?? "th"}, ${new Date(time).getUTCFullYear()}`;
  return `${time === today() ? "Today, " : ""}${name}${isSelected ? ", selected" : ""}`;
};
const arrow = (size: number, path: string): View => ({
  attributes: {
    class: "rdp-chevron",
    height: size,
    viewBox: "0 0 24 24",
    width: size,
  },
  children: [{ attributes: { d: path }, key: "path", tag: "path" }],
  key: "arrow",
  tag: "svg",
});
const quiet =
  "border: 0px; clip: rect(0px, 0px, 0px, 0px); height: 1px; margin: -1px; overflow: hidden; padding: 0px; position: absolute; width: 1px; white-space: nowrap; overflow-wrap: normal;";
const menu = (
  kind: "months" | "years",
  label: string,
  caption: string,
  options: readonly { isShut?: boolean; label: string; value: number }[],
  current: number,
  pick: (value: number) => void
): View => ({
  ...plain(
    "DatePickerField__dropdown-root",
    [
      {
        attributes: {
          "aria-label": label,
          class: `hsfc-DatePickerField__dropdown rdp-${kind}_dropdown`,
        },
        children: options.map(({ isShut, label: name, value }) => ({
          attributes: { disabled: isShut, value },
          children: [name],
          key: String(value),
          tag: "option",
        })),
        key: "menu",
        on: {
          change: (event) => pick(Number(controlOf(event).value)),
        },
        tag: "select",
        value: String(current),
      },
      plain(
        "DatePickerField__caption-label",
        [caption, arrow(18, "M5 9h14l-7 8z")],
        { "aria-hidden": "true" },
        "span"
      ),
    ],
    { "data-disabled": "false" },
    "span"
  ),
  key: kind,
});

interface CalendarView {
  choose: (time: number) => void;
  days: EmbedDays | undefined;
  id: string;
  /** Escape goes back to the field. */
  leave: () => void;
  on: NonNullable<View["on"]>;
  selected: number | undefined;
}
/** The months from which visitors choose a day, next to a field. */
export const createCalendar = (host: ViewHost) => {
  const { locale, redraw, signal } = host;
  const language = languageFor(locale);
  const weekStart = weekStartOf(language);
  const isMirrored = isRightToLeft(locale);
  const local = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language, { timeZone: "UTC", ...options });
  const captions = local({ month: "long", year: "numeric" });
  const months = local({ month: "long" });
  const weekdays = local({ weekday: "short" });
  let isOpen = false;
  let month: number | undefined;
  let focused: number | undefined;
  let element: HTMLElement | undefined;
  let anchor: HTMLElement | undefined;
  let spot = "";

  /** Below the field, or above it, but always within the window. */
  const place = () => {
    const view = anchor?.ownerDocument.defaultView;
    if (!anchor || !element || !view) {
      return;
    }
    const space = view.innerHeight;
    const highest = space - 2 * edge - reserve;
    element.style.maxHeight = `${highest}px`;
    const { offsetHeight } = element;
    const { bottom, left, top } = anchor.getBoundingClientRect();
    const missingBelow = bottom + offsetHeight + edge - space;
    const missingAbove = edge + offsetHeight - top;
    const isAbove = missingBelow > 0 && missingAbove < missingBelow;
    const wanted = isAbove ? top - offsetHeight : bottom;
    const start = Math.max(edge, Math.min(wanted, space - edge - offsetHeight));
    spot = `position: absolute; left: 0px; top: 0px; transform: translate(${Math.round(left)}px, ${Math.round(start)}px); max-height: ${highest}px; overflow-y: auto; transition-property: opacity; transition-duration: 250ms;`;
    redraw();
  };
  const open = (field: HTMLElement | undefined) => {
    if (isOpen || !field) {
      return;
    }
    anchor = field;
    isOpen = true;
    spot = "position: absolute; left: 0px; top: 0px; overflow-y: auto;";
    redraw();
    place();
    field.ownerDocument.defaultView?.addEventListener("resize", place, {
      signal,
    });
  };
  const close = () => {
    if (isOpen) {
      isOpen = false;
      focused = undefined;
      anchor?.ownerDocument.defaultView?.removeEventListener("resize", place);
      redraw();
    }
  };
  const enter = () => {
    const grid = element?.querySelector('[role="grid"]');
    const button =
      grid?.querySelector('button[tabindex="0"]') ??
      grid?.querySelector("button:not([disabled])");
    if (button) {
      htmlOf(button).focus({ preventScroll: true });
    }
  };
  const draw = ({
    choose,
    days,
    id,
    leave,
    on,
    selected,
  }: CalendarView): ViewChild => {
    if (!isOpen) {
      return;
    }
    const now = monthOf(today());
    const first =
      days?.from === undefined
        ? (Math.floor(now / 12) - yearsShown) * 12
        : monthOf(days.from);
    const last = monthOf(days?.until ?? today() + yearsShown * 365 * dayLength);
    const shown = Math.min(
      Math.max(
        month ?? (selected === undefined ? now : monthOf(selected)),
        first
      ),
      last
    );
    const start = startOfMonth(shown);
    const offset = (weekdayOf(start) - weekStart + 7) % 7;
    const grid = Array.from(
      { length: weeksShown * 7 },
      (_, index) => start + (index - offset) * dayLength
    );
    const isClosed = (time: number) => days?.isClosed(time) ?? false;
    const inMonth = grid.filter(
      (time) => monthOf(time) === shown && !isClosed(time)
    );
    const target =
      [focused, selected, today()].find(
        (time) => time !== undefined && inMonth.includes(time)
      ) ?? inMonth[0];
    const show = (next: number) => {
      month = Math.min(Math.max(next, first), last);
      redraw();
    };
    const focusDay = (time: number, step: number) => {
      let next = time;
      // A calendar of closed days would keep this going forever.
      for (let tries = 0; isClosed(next) && tries < 800; tries += 1) {
        next += Math.sign(step) * dayLength;
      }
      const wanted = monthOf(next);
      if (isClosed(next) || wanted < first || wanted > last) {
        return;
      }
      focused = next;
      show(wanted);
      const button = element?.querySelector(
        `[data-day="${isoOf(next)}"] button`
      );
      if (button) {
        htmlOf(button).focus();
      }
    };
    const press = (event: Event, time: number) => {
      const { key, shiftKey } = keyOf(event);
      const ahead = isMirrored ? -1 : 1;
      const sideways = (move: number) =>
        shiftKey ? moveMonths(time, move) : time + move * dayLength;
      const upright = (move: number) =>
        shiftKey ? moveMonths(time, move * 12) : time + move * 7 * dayLength;
      const paged = (move: number) =>
        moveMonths(time, shiftKey ? move * 12 : move);
      const place7 = (weekdayOf(time) - weekStart + 7) % 7;
      const moves = new Map<string, () => readonly [number, number]>(
        Object.entries({
          ArrowDown: () => [upright(1), 1],
          ArrowLeft: () => [sideways(-ahead), -ahead],
          ArrowRight: () => [sideways(ahead), ahead],
          ArrowUp: () => [upright(-1), -1],
          End: () => [time + (6 - place7) * dayLength, 1],
          Home: () => [time - place7 * dayLength, -1],
          PageDown: () => [paged(1), 1],
          PageUp: () => [paged(-1), -1],
        })
      );
      const move = moves.get(key);
      if (move) {
        event.preventDefault();
        event.stopPropagation();
        focusDay(...move());
      }
    };
    const dayOf = (time: number): View => {
      const isOutside = monthOf(time) !== shown;
      const isShut = isClosed(time);
      const isSelected = time === selected;
      const isToday = time === today();
      const isFocused = time === focused && !isOutside;
      return {
        attributes: {
          "aria-selected": isSelected ? "true" : undefined,
          class: [
            "hsfc-DatePickerField__day",
            isFocused && "rdp-focused",
            isShut && "rdp-disabled",
            isOutside && "hsfc-DatePickerField__day--outside",
            isToday && "hsfc-DatePickerField__day--today",
            isSelected && "hsfc-DatePickerField__day--selected",
          ]
            .filter(Boolean)
            .join(" "),
          "data-day": isoOf(time),
          "data-disabled": isShut ? "true" : undefined,
          "data-focused": isFocused ? "true" : undefined,
          "data-month": isOutside ? isoOf(time).slice(0, 7) : undefined,
          "data-outside": isOutside ? "true" : undefined,
          "data-selected": isSelected ? "true" : undefined,
          "data-today": isToday ? "true" : undefined,
          role: "gridcell",
        },
        children: [
          {
            attributes: {
              "aria-label": nameOfDay(time, isSelected),
              class: "rdp-day_button",
              disabled: isShut,
              tabindex: time === target ? 0 : -1,
              type: "button",
            },
            children: [String(new Date(time).getUTCDate())],
            key: "button",
            on: {
              click: () => choose(time),
              focus() {
                if (focused !== time) {
                  focused = time;
                  redraw();
                }
              },
              keydown: (event) => press(event, time),
            },
            tag: "button",
          },
        ],
        key: isoOf(time),
        tag: "td",
      };
    };
    const turn = (label: string, step: -1 | 1): View => {
      const canTurn = step === -1 ? shown > first : shown < last;
      return {
        attributes: {
          "aria-disabled": canTurn ? undefined : "true",
          "aria-label": label,
          class: "hsfc-DatePickerField__nav-button",
          tabindex: canTurn ? undefined : -1,
          type: "button",
        },
        children: [
          arrow(
            24,
            step === -1
              ? "M15 4 7 12l8 8 2-2-6-6 6-6z"
              : "m9 4 8 8-8 8-2-2 6-6-6-6z"
          ),
        ],
        key: label,
        on: { click: () => canTurn && show(shown + step) },
        tag: "button",
      };
    };
    const yearShown = Math.floor(shown / 12);
    const firstYear = Math.floor(first / 12);
    const caption = plain(
      "DatePickerField__month-caption",
      [
        plain("DatePickerField__dropdowns", [
          menu(
            "months",
            "Choose the Month",
            months.format(start),
            Array.from({ length: 12 }, (_, index) => ({
              isShut:
                yearShown * 12 + index < first || yearShown * 12 + index > last,
              label: months.format(startOfMonth(yearShown * 12 + index)),
              value: index,
            })),
            shown % 12,
            (value) => show(yearShown * 12 + value)
          ),
          menu(
            "years",
            "Choose the Year",
            String(yearShown),
            Array.from(
              { length: Math.floor(last / 12) - firstYear + 1 },
              (_, index) => ({
                label: String(firstYear + index),
                value: firstYear + index,
              })
            ),
            yearShown,
            (value) => show(value * 12 + (shown % 12))
          ),
          {
            attributes: { "aria-live": "polite", role: "status", style: quiet },
            children: [captions.format(start)],
            key: "status",
            tag: "span",
          },
        ]),
      ],
      { "data-animated-caption": "true" }
    );
    const table: View = {
      ...plain(
        "DatePickerField__month-grid",
        [
          {
            attributes: { "aria-hidden": "true" },
            children: [
              {
                attributes: {
                  class: "rdp-weekdays",
                  "data-animated-weekdays": "true",
                },
                children: grid.slice(0, 7).map((time) => ({
                  ...plain(
                    "DatePickerField__weekday",
                    [weekdays.format(time)],
                    { "aria-label": spoken.weekday.format(time), scope: "col" },
                    "th"
                  ),
                  key: String(weekdayOf(time)),
                })),
                key: "names",
                tag: "tr",
              },
            ],
            key: "head",
            tag: "thead",
          },
          {
            attributes: { class: "rdp-weeks", "data-animated-weeks": "true" },
            children: Array.from({ length: weeksShown }, (_, week) => ({
              attributes: { class: "rdp-week" },
              children: grid.slice(week * 7, week * 7 + 7).map(dayOf),
              key: String(week),
              tag: "tr",
            })),
            key: "body",
            tag: "tbody",
          },
        ],
        {
          "aria-label": spoken.month.format(start),
          "aria-multiselectable": "false",
          role: "grid",
        },
        "table"
      ),
    };
    return {
      ...block("DatePickerField", { id, style: spot }, [
        {
          attributes: {
            class: "rdp-root",
            "data-floating-ui-focusable": "",
            "data-mode": "single",
            lang: language,
          },
          children: [
            plain("DatePickerField__months", [
              plain(
                "DatePickerField__nav",
                [
                  turn("Go to the Previous Month", -1),
                  turn("Go to the Next Month", 1),
                ],
                { "aria-label": "Navigation bar", "data-animated-nav": "true" },
                "nav"
              ),
              plain("DatePickerField__month", [caption, table], {
                "data-animated-month": "true",
              }),
            ]),
          ],
          key: "root",
          tag: "div",
        },
      ]),
      key: "calendar",
      mounted(created: HTMLElement) {
        element = created;
      },
      on: {
        ...on,
        keydown(event) {
          if (keyOf(event).key === "Escape") {
            event.preventDefault();
            leave();
          }
        },
      },
    };
  };
  return {
    close,
    draw,
    enter,
    get isOpen() {
      return isOpen;
    },
    open,
    /** Turn to the month of a day that the visitor typed. */
    turnTo(time: number) {
      month = monthOf(time);
    },
  };
};
