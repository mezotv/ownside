import { memberOf } from "@ownside/core/forms";
import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { accountMarkup } from "@ownside/widget/markup";
import { safeMedia } from "@ownside/widget/urls";

import type { Api } from "./api.js";
import { parentElementOf } from "./elements.js";
import { toActivity } from "./events.js";
import type { Hub } from "./hub.js";
import { isPress, node, place, styleDocument } from "./nodes.js";

export interface FlowMenuOptions {
  footer?: string;
  header?: string;
  /** The address of a picture that replaces the bell. */
  icon?: string;
  /** For example `left`, `bottom-right` or `top-center`. The default is `center`. */
  position?: string;
}

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const positions = new Set([
  "bottom",
  "bottom-center",
  "bottom-left",
  "bottom-right",
  "center",
  "left",
  "right",
  "top",
  "top-center",
  "top-left",
  "top-right",
]);
const contentId = "appcues-widget-content";
/**
 * A font without visible characters, made for this package. It has the measures of the
 * icon font of Appcues (ascent 850, descent 150 of 1000), which place the icon or the
 * picture of an account. Browsers round them differently on each system, so fixed sizes
 * would fit only one of them.
 */
const iconFont =
  "d09GMgABAAAAAADkAAoAAAAAAiwAAACdAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAABmAANMoBATYCJAMGywYEIAU8ByAbdgEILgpjY2n0KzcuWBnlFSGE/i/F8/X37NzdDaLkjz+hNPHwYxhRM818wFhLrJb68qtXPFOJQHVc4f9ucBxQgOMsi286eAA66GCDTjBswGHLMORf1OTlZMQC3NZgWc3/4d4dAIAFCo1NCzZjYYxg/fdHAgThc8yLdf/gW28agFYgPIlz7R5UCpkaVwERBJSIljmLUqDK7E+7DTYAAAAA";

const sheet = `
@font-face { font-family: "appcues-widget-measures"; src: url("data:font/woff2;base64,${iconFont}") format("woff2"); }
.appcues-widget, .appcues-widget *, .appcues-widget-container * { box-sizing: border-box; }
.appcues-widget { display: inline-block; position: relative; }
.appcues-widget-icon { background: none; border: none; cursor: pointer; display: inline-block; font-family: "appcues-widget-measures"; font-size: 30px; white-space: nowrap; font-style: normal; font-weight: 400; line-height: 1; overflow: visible; position: relative; text-align: center; width: 1em; }
.appcues-icon-bell::before { background: currentcolor; content: ""; display: inline-block; height: 1em; mask: url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0-6 6v5l-2 3h16l-2-3V9a6 6 0 0 0-6-6zM10 19a2 2 0 0 0 4 0z"/></svg>') center / 1em; vertical-align: top; width: 0.8em; }
.appcues-widget-icon::after { background: #f0bc00; border-radius: 20px; bottom: -0.5em; color: #fff; content: attr(data-appcues-count); font: 600 0.4em/13px "Helvetica Neue", Helvetica, Arial, sans-serif; height: 14px; min-width: 14px; padding: 0 0.4em; position: absolute; right: -0.5em; white-space: nowrap; }
.appcues-widget-container { bottom: 0; display: none; left: 0; position: absolute; right: 0; top: 0; z-index: 999999999; }
.appcues-widget-container.appcues-active { display: block; }
.appcues-widget-backdrop { height: 100%; position: absolute; width: 100%; z-index: 999999995; }
.appcues-widget-dropdown { background: #fff; border: 1px solid #eee; left: 50%; margin: 10px auto 0 -150px; padding: 5px; position: relative; top: 100%; width: 300px; z-index: 1000000000; }
.appcues-widget-dropdown.appcues-widget-fixed { position: fixed; }
.appcues-widget-dropdown::before, .appcues-widget-dropdown::after { border: solid transparent; bottom: 100%; content: " "; height: 0; left: 50%; pointer-events: none; position: absolute; width: 0; }
.appcues-widget-dropdown::before { border-bottom-color: #eee; border-width: 11px; margin-left: -11px; }
.appcues-widget-dropdown::after { border-bottom-color: #fff; border-width: 10px; margin-left: -10px; }
.appcues-widget-dropdown[class*="appcues-widget-top"] { transform: translateY(-100%); }
.appcues-widget-dropdown[class*="appcues-widget-top"]::before, .appcues-widget-dropdown[class*="appcues-widget-top"]::after { border-bottom-color: transparent; border-top-color: #fff; top: 100%; }
.appcues-widget-dropdown:is(.appcues-widget-right, .appcues-widget-top-right, .appcues-widget-bottom-right)::before, .appcues-widget-dropdown:is(.appcues-widget-right, .appcues-widget-top-right, .appcues-widget-bottom-right)::after { left: 1em; right: auto; }
.appcues-widget-dropdown:is(.appcues-widget-left, .appcues-widget-top-left, .appcues-widget-bottom-left)::before { left: auto; margin: 0 1px 0 0; right: 0.25em; }
.appcues-widget-dropdown:is(.appcues-widget-left, .appcues-widget-top-left, .appcues-widget-bottom-left)::after { left: auto; margin: 0 2px 0 0; right: 0.25em; }
.appcues-widget-header { border-bottom: 1px solid #ecf0f1; padding: 5px; }
.appcues-widget-content { max-height: 400px; overflow-y: scroll; position: relative; }
.appcues-widget-list { border-bottom: 1px solid #eee; list-style: none; margin: 0; padding: 0; text-align: left; }
.appcues-widget-list li { border-bottom: 1px solid #eee; color: #ccc; margin: 0; padding: 0; position: relative; }
.appcues-widget-list:last-child, .appcues-widget-list li:last-child { border-bottom: none; }
.appcues-widget-list li.appcues-unread { color: #222; font-weight: 700; }
.appcues-widget-list li.appcues-nothing-new { color: #777; font-size: 14px; padding: 5px; }
.appcues-widget-list a { cursor: pointer; display: block; padding: 0.5em 50px 0.5em 0.5em; transition: background-color 0.2s ease-out; word-break: break-word; }
.appcues-widget-list a:hover { background-color: #f8f8f8; }
.appcues-widget-list time { bottom: 5px; font-size: 80%; font-weight: 400; line-height: 140%; position: absolute; right: 5px; top: 5px; }
`;

const dayOf = (version: Fields[string]) => {
  const date = new Date(Number(version));
  return Number.isNaN(date.getTime())
    ? ""
    : `${months[date.getMonth()]} ${date.getDate()}`;
};

const isFixed = (target: Element | null): boolean =>
  target !== null &&
  target !== document.body &&
  (getComputedStyle(target).position === "fixed" ||
    isFixed(parentElementOf(target)));
/** The point below the middle of an element, in the page. */
const pointBelow = (target: HTMLElement, position: string) => {
  let [left, top] = [target.offsetWidth / 2, target.offsetHeight + 10];
  let item: Element | null = target;
  while (item && "offsetParent" in item) {
    // SAFETY: Elements with this member are HTML elements.
    const placed = item as HTMLElement;
    const parent = memberOf(placed, "offsetParent");
    if (!parent) {
      break;
    }
    left += memberOf(placed, "offsetLeft");
    top += memberOf(placed, "offsetTop");
    item = parent;
  }
  const isTop = position.includes("top");
  const aside = isTop ? 130 : 135;
  if (position.includes("left")) {
    left -= isTop ? 140 : aside;
  } else if (position.includes("right")) {
    left += aside;
  }
  return { left, top: isTop ? top - 70 : top };
};
const framed = (value: string | undefined, name: string) =>
  value
    ? node("div", { class: `appcues-widget-${name}` }, accountMarkup(value))
    : null;

/** Keep the address as the page wrote it. */
const picture = (address: string) => {
  const image = node("img", { alt: "" });
  if (safeMedia(address)) {
    image.setAttribute("src", address);
  }
  return image;
};
const focusItem = (item: Element | null | undefined) => {
  if (item && "focus" in item) {
    item.setAttribute("tabindex", "0");
    // SAFETY: Elements with this member are HTML or SVG elements.
    (item as HTMLElement).focus();
  }
};

/** The bell with a list of flows that `Appcues.loadLaunchpad()` adds to the page. */
export const createFlowMenu = (
  hub: Hub,
  api: Api,
  show: (id: string) => Promise<void>,
  selector: string,
  options: FlowMenuOptions
) => {
  const { signal } = hub;
  const position = options.position || "default";
  const side = positions.has(position) ? position : "center";
  let flows: Fields[] = [];
  let history: Fields = {};
  let isOpen = false;
  let owner: HTMLElement | undefined;
  const iconHolder = node("div", { class: "appcues" });
  const listHolder = node("div", { class: "appcues" });

  const report = (id: string, details: Fields = {}) => {
    const event = { ...details, id, timestamp: Date.now() };
    void hub.announce(id, event);
    hub.send({ events: [toActivity(event)] });
  };
  const isSeen = ({ id, migrated_from_step_id: older }: Fields) =>
    Boolean(history[String(id)] || (older && history[String(older)]));

  const menu = {
    choose(event: Event, id: string, seen: boolean) {
      menu.toggle();
      event.preventDefault();
      event.stopPropagation();
      void show(id);
      report("widget_item_clicked", { flowId: id, hasBeenSeen: seen });
    },
    close() {
      if (isOpen) {
        isOpen = false;
        menu.draw();
        report("widget_closed");
      }
    },
    draw() {
      const target = document.documentElement.querySelector(selector);
      if (!iconHolder.isConnected && target && "offsetParent" in target) {
        // SAFETY: Only HTML elements have this member.
        owner = target as HTMLElement;
        owner.classList.add("appcues-widget");
        owner.append(iconHolder);
      }
      if (!owner || !target) {
        return;
      }
      if (!listHolder.isConnected) {
        document.body.append(listHolder);
      }
      menu.drawIcon();
      menu.drawList(owner);
    },
    drawIcon() {
      const count = String(
        flows.filter(({ id }) => !history[String(id)]).length
      );
      const known = iconHolder.firstElementChild;
      const icon =
        known ??
        node(
          "button",
          {
            "aria-controls": "appcues-widget-list",
            "aria-haspopup": "true",
            class: `${options.icon ? "" : "appcues-icon-bell "}appcues-widget-icon appcues-icon appcues-icon-visible appcues-in appcues-slide`,
            id: "appcues-widget-icon",
            tabindex: 0,
            type: "button",
          },
          options.icon ? picture(options.icon) : node("i", {})
        );
      // SAFETY: The icon is the button from above.
      (icon as HTMLElement).dataset.appcuesCount = count;
      icon.toggleAttribute("aria-expanded", isOpen);
      icon.setAttribute("aria-label", `${count} unseen flows`);
      if (known) {
        return;
      }
      icon.addEventListener("click", () => {
        menu.toggle();
        listHolder.querySelector<HTMLElement>(`#${contentId} > ul`)?.focus();
      });
      icon.addEventListener("mousedown", () => {
        // SAFETY: The icon is the button from above.
        place(icon as HTMLElement, { outline: "none" });
      });
      icon.addEventListener("keyup", (event) => {
        // SAFETY: A keyup event is always a keyboard event.
        if ((event as KeyboardEvent).key === "Tab") {
          // SAFETY: The icon is the button from above.
          (icon as HTMLElement).style.removeProperty("outline");
          menu.close();
        }
      });
      iconHolder.append(icon);
    },
    drawItem(item: Fields, index: number) {
      const id = String(item.id);
      const seen = isSeen(item);
      const link = node(
        "a",
        { "data-isread": String(seen), "data-itemid": id },
        textOf(item.name),
        node("time", {}, dayOf(item.version_id))
      );
      const entry = node(
        "li",
        {
          class: seen ? "appcues-read" : "appcues-unread",
          id: `appcues-widget-listitem-${index}`,
          tabindex: -1,
        },
        link
      );
      const choose = (event: Event) => menu.choose(event, id, seen);
      link.addEventListener("click", choose);
      entry.addEventListener("keyup", (event) => {
        if (isPress(event)) {
          choose(event);
        }
      });
      return entry;
    },
    drawList(target: HTMLElement) {
      const sorted = flows.toSorted(
        (one, two) => Number(two.version_id) - Number(one.version_id)
      );
      const fresh = sorted.filter((item) => !isSeen(item));
      const seen = sorted.filter(isSeen);
      const list = (
        items: HTMLElement[],
        hasNext: boolean,
        id: string | null = null
      ) => {
        const created = node(
          "ul",
          {
            "aria-activedescendant": "appcues-widget-listitem-0",
            class: "appcues-widget-list",
            id,
            tabindex: 0,
          },
          ...items
        );
        created.addEventListener("keydown", (event) =>
          menu.move(created, event, hasNext)
        );
        return created;
      };
      const dropdown = node(
        "div",
        {
          class: `appcues-widget-dropdown${isFixed(target) ? " appcues-widget-fixed" : ""} appcues-widget-${side}`,
        },
        framed(options.header, "header"),
        node(
          "div",
          { class: contentId, id: contentId, tabindex: -1 },
          list(
            fresh.length > 0
              ? fresh.map(menu.drawItem)
              : [
                  node(
                    "li",
                    { class: "appcues-nothing-new" },
                    "There's nothing new to see here!"
                  ),
                ],
            seen.length > 0
          ),
          list(seen.map(menu.drawItem), false, "appcues-widget-list-unseen")
        ),
        framed(options.footer, "footer")
      );
      const backdrop = node("div", { class: "appcues-widget-backdrop" });
      backdrop.addEventListener("click", menu.toggle);
      const container = node(
        "div",
        {
          class: `appcues-widget-container${isOpen ? " appcues-active" : ""}`,
        },
        backdrop,
        dropdown
      );
      if (isOpen) {
        const { left, top } = pointBelow(target, position);
        place(dropdown, { left: `${left}px`, top: `${top}px` });
      }
      listHolder.replaceChildren(container);
    },
    /** Arrow keys go through the items, and Tab leaves the list. */
    move(list: Element, { key }: KeyboardEvent, hasNext: boolean) {
      const active = list.querySelector('[tabindex="0"]');
      if (key === "ArrowDown") {
        focusItem(active?.nextElementSibling ?? list.firstElementChild);
      } else if (key === "ArrowUp") {
        focusItem(
          active
            ? (active.previousElementSibling ?? list.lastElementChild)
            : list.firstElementChild
        );
      } else if (key === "Tab") {
        if (hasNext) {
          focusItem(list.lastElementChild);
        } else {
          menu.close();
          iconHolder.querySelector("button")?.focus();
        }
      }
      if (active !== document.activeElement) {
        active?.setAttribute("tabindex", "-1");
      }
    },
    toggle() {
      if (isOpen) {
        menu.close();
        return;
      }
      isOpen = true;
      menu.draw();
      report("widget_opened");
    },
  };

  const load = async () => {
    const [seen, found] = await Promise.all([api.history(), api.flows()]);
    if (signal.aborted) {
      return;
    }
    history = fieldsOf(seen?.journeys);
    flows = listOf(found?.contents).filter(isFields);
    menu.draw();
  };
  const unstyle = styleDocument(document, [sheet]);
  menu.draw();
  void load();
  // The element can appear after the call. Look for it whenever something happens.
  hub.notices.activity.on(signal, () => {
    if (!iconHolder.isConnected) {
      menu.draw();
    }
  });
  signal.addEventListener(
    "abort",
    () => {
      unstyle();
      iconHolder.remove();
      listHolder.remove();
      owner?.classList.remove("appcues-widget");
    },
    { once: true }
  );
};
