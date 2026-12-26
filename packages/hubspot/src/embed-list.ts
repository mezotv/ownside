import {
  block,
  controlOf,
  htmlOf,
  isRightToLeft,
  keyOf,
  plain,
} from "./embed-shell.js";
import type { ViewHost } from "./embed-shell.js";
import type { View } from "./forms-view.js";

export interface ListItem {
  label: string;
  value: string;
}
interface ListView {
  choose: (value: string) => void;
  id?: string;
  isSearchable: boolean;
  items: readonly ListItem[];
  selected: string | undefined;
}
const fewest = 3;
const most = 7;
const gap = 10;

const heightOf = (element: Element | null | undefined) =>
  element ? htmlOf(element).offsetHeight : 0;
/** Put the open list below its control, else above, else over it. */
const placeList = (list: HTMLElement, anchor: HTMLElement, count: number) => {
  const items = list.querySelector("ul");
  const row = heightOf(items?.firstElementChild);
  const search = heightOf(items?.previousElementSibling);
  const heightWith = (rows: number) =>
    Math.min(rows, count) * row + search + (count > rows ? row / 2 : 0);
  const least = heightWith(fewest);
  const space = anchor.ownerDocument.defaultView?.innerHeight ?? 0;
  const { bottom, top } = anchor.getBoundingClientRect();
  const { offsetHeight, offsetLeft: left, offsetTop } = anchor;
  const place = (min: number, max: number, start: number) =>
    `min-height: ${min}px; max-height: ${max}px; top: ${start}px; left: ${left}px;`;
  if (bottom + least + gap <= space) {
    return place(
      least,
      Math.min(heightWith(most), space - bottom - 2 * gap),
      offsetTop + offsetHeight + gap
    );
  }
  if (top - least - gap >= 0) {
    return place(least, least, offsetTop - least - gap);
  }
  const start = top + (offsetHeight - least) / 2;
  const full = space - 2 * gap;
  if (start - gap <= 0 || start + least + gap >= space) {
    return place(full, full, offsetTop - top + gap);
  }
  const height = Math.min(least, full);
  return place(height, height, offsetTop + (offsetHeight - least) / 2);
};
const focusItem = (item: Element | null | undefined) => {
  if (item) {
    htmlOf(item).focus();
  }
};

/** The list of choices below a field, which visitors can search. */
export const createList = (host: ViewHost) => {
  const { locale, redraw, text } = host;
  let isOpen = false;
  let query = "";
  let style = "";
  let element: HTMLElement | undefined;
  const items = () => element?.querySelector("ul")?.children;
  const close = () => {
    if (isOpen) {
      isOpen = false;
      query = "";
      redraw();
    }
  };
  const enter = () => {
    const all = [...(items() ?? [])];
    focusItem(
      (query.trim() === "" &&
        all.find((item) => item.getAttribute("aria-selected") === "true")) ||
        all[0]
    );
  };
  const open = (anchor: HTMLElement | undefined) => {
    if (isOpen || !anchor) {
      return;
    }
    isOpen = true;
    // The size of the list only shows once it is on the page.
    style = "position: fixed; opacity: 0;";
    redraw();
    if (!element) {
      return;
    }
    style = placeList(element, anchor, items()?.length ?? 0);
    redraw();
  };
  const draw = ({
    choose,
    id,
    isSearchable,
    items: all,
    selected,
  }: ListView) => {
    const isMirrored = isRightToLeft(locale);
    const wanted = query.trim().toLowerCase();
    const found = isSearchable
      ? all.filter(({ label }) => label.toLowerCase().includes(wanted))
      : all;
    const search = (): View =>
      plain("DropdownOptions__Search", [
        {
          ...block(
            "TextInput",
            {
              "aria-label": text("SEARCH_PLACEHOLDER") || "Search",
              placeholder: text("SEARCH_PLACEHOLDER") || "Search",
              role: "searchbox",
              type: "text",
            },
            [],
            "input"
          ),
          on: {
            input(event) {
              query = controlOf(event).value;
              redraw();
            },
            keydown(event) {
              const { key } = keyOf(event);
              if (key === "Enter") {
                event.preventDefault();
                const [only] = found;
                if (only && found.length === 1) {
                  choose(only.value);
                }
              } else if (key === "ArrowDown") {
                event.preventDefault();
                enter();
              } else if (key === "Escape") {
                event.preventDefault();
                close();
              }
            },
          },
          value: query,
        },
      ]);
    const itemOf = ({ label, value }: ListItem, index: number): View => ({
      attributes: {
        "aria-selected": String(value === selected),
        class: `hsfc-DropdownOptions__List__ListItem${value === selected ? " hsfc-DropdownOptions__List__ListItem--selected" : ""}`,
        role: "option",
        tabindex: 0,
      },
      children: [label],
      key: `${value}-${index}`,
      on: {
        click: () => choose(value),
        keydown(event) {
          // SAFETY: Only the items of the list have this listener.
          const item = event.currentTarget as Element;
          const { key } = keyOf(event);
          if (key === "Enter") {
            event.preventDefault();
            choose(value);
          } else if (key === "ArrowUp") {
            event.preventDefault();
            focusItem(
              item.previousElementSibling ?? element?.querySelector("input")
            );
          } else if (key === "ArrowDown") {
            event.preventDefault();
            focusItem(item.nextElementSibling);
          } else if (key === "Escape") {
            event.preventDefault();
            close();
          }
        },
      },
      tag: "li",
    });
    const nothing: View = {
      attributes: {
        "aria-disabled": "true",
        class:
          "hsfc-DropdownOptions__List__ListItem hsfc-DropdownOptions__List__ListItem--disabled",
      },
      children: [text("SEARCH_NO_MATCHES") || "No matches found"],
      key: "nothing",
      tag: "li",
    };
    return {
      ...block(
        "DropdownOptions",
        {
          class: `hsfc-DropdownOptions${isMirrored ? " hsfc-DropdownOptions--rtl" : ""}`,
          style: isOpen ? style : "display: none;",
        },
        [
          isSearchable && search(),
          plain(
            "DropdownOptions__List",
            found.length > 0 ? found.map(itemOf) : [nothing],
            { id, role: "listbox" },
            "ul"
          ),
        ]
      ),
      key: "list",
      mounted(list: HTMLElement) {
        element = list;
      },
    };
  };
  return {
    close,
    draw,
    get isOpen() {
      return isOpen;
    },
    open,
    toggle(anchor: HTMLElement | undefined) {
      if (isOpen) {
        close();
      } else {
        open(anchor);
      }
    },
  };
};
export type EmbedList = ReturnType<typeof createList>;
/** Something is made once for each question, and kept. */
export const perQuestion = <Item>(create: (name: string) => Item) => {
  const known = new Map<string, Item>();
  return (name: string) => {
    const item = known.get(name) ?? create(name);
    known.set(name, item);
    return item;
  };
};
