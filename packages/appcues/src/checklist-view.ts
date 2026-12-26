import { later } from "@ownside/core/client";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  drawing,
  fillFrame,
  frameNode,
  holdFocus,
  node,
  onPress,
  place,
} from "./nodes.js";
import { checklistSheet } from "./sheets.js";

export interface Checklist {
  /** The visitor is asked whether to dismiss the list. */
  confirming: boolean;
  data: Fields;
  /** Open the list once a flow no longer hides it. */
  expandLater: boolean;
  id: string;
  status: "dismissed" | "hiding" | "ready" | "showing" | undefined;
  view: "collapsed" | "expanded" | "first" | undefined;
}
export interface Corner {
  x: number;
  y: number;
}
export interface ChecklistActions {
  ask: () => void;
  dismiss: (completed: boolean) => void;
  keep: () => void;
  leave: () => void;
  minimize: () => void;
  start: (item: Fields) => void;
  toggle: () => void;
}
export const itemsOf = ({ data }: Checklist) =>
  listOf(data.items).map(fieldsOf);

const edge = 30;
const offscreen = -300;
const width = 364;
const collapsedHeight = 60;
const spaceAround = 68;
const beaconSpace = 16;

const icon = (size: number, path: string, color: string) =>
  drawing(
    "svg",
    { height: `${size}px`, viewBox: "0 0 16 16", width: `${size}px` },
    drawing("path", {
      d: path,
      fill: "none",
      stroke: color,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "2",
    })
  );
const paths = {
  arrow: "M2 8h11M9 3l5 5-5 5",
  check: "M2 8.500l4 4L14 4",
  done: "M5 8.200l2.200 2.200L11.500 6M8 1a7 7 0 1 0 7 7",
  down: "M4 6l4 4 4-4",
};

/** Values of an account may only end up in declarations, not add rules. */
const plainValue = (value: Value) =>
  (textOf(value) ?? "").replaceAll(/[{}<>;@\\]/gu, "");
const accountRules = (styles: Fields) => {
  const accent = plainValue(styles.beacon_background_color);
  const success = plainValue(styles.success_color);
  const background = plainValue(styles.custom_background_color);
  const color = plainValue(styles.custom_font_color);
  const hover = plainValue(styles.custom_hover_state_color);
  const font = plainValue(styles.font);
  return [
    `.item:hover:not(.completed, .locked) a, .item:hover:not(.completed, .locked) .sequential-label, .checklist-congrats:hover .dismiss-link, .skip-link:hover { color: ${accent}; }
    .item:hover:not(.completed, .locked) .checkmark { border-color: ${accent}; }
    .item.completed .checkmark { border-color: ${success}; background-color: ${success}; }
    .checklist-header.checklist-congrats h1 { color: ${success}; }`,
    font &&
      `.checklist-main :is(.title, .checklist-congrats h1, p, .dismiss-link), .beacon :is(.label, .badge), .desc, .completed-caption, .sequential-label, .item a, .skip-link, .dismiss-text, .button-default { font-family: ${font}; }`,
    background &&
      `.checklist-main, .item .checkmark, .dismiss-container, .checklist-header.checklist-congrats { background-color: ${background}; }`,
    color &&
      `.checklist-main :is(.title, .desc, .completed-caption, .sequential-label, .item a, .item p, .checkmark, .skip-link, .dismiss-text, .button-default, .checklist-congrats p) { color: ${color}; }
      .checklist-header { border-bottom: 1px solid ${color}; }
      .item .checkmark { border: 2px solid ${color}; }
      .skip-link:hover, .item:hover:not(.actionless) p { color: ${accent}; }`,
    hover && `.item:hover:not(.actionless) { background-color: ${hover}; }`,
  ]
    .filter(Boolean)
    .join("\n");
};

const press = (target: HTMLElement, task: () => void) => {
  onPress(target, task);
  return target;
};
/** The picture above the congratulations. */
const drawSuccess = (styles: Fields) => {
  const custom = textOf(styles.custom_success_image_url);
  const code = textOf(styles.success_image_code) || "default";
  if (custom || !["default", "none"].includes(code)) {
    const image = node("img", {
      alt: custom ? "Success!" : "",
      src:
        custom ||
        `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/${code}.svg`,
    });
    place(image, { height: "60px", width: "60px" });
    return image;
  }
  return code === "none"
    ? null
    : icon(60, paths.done, plainValue(styles.success_color));
};

/** Draw one list in its own frame. */
export const createChecklistView = (
  signal: AbortSignal,
  styling: string,
  actions: ChecklistActions
) => {
  const frame = frameNode();
  const holder = node("appcues-checklist", {}, frame);
  const main = node("div", {
    class: "checklist-main",
    id: "appcues-checklist-main",
  });
  const label = node("div", { class: "label" });
  const badge = node("div", { class: "badge" });
  const beacon = press(
    node("div", {
      "aria-controls": "appcues-checklist-main",
      class: "beacon",
      role: "button",
      tabindex: 0,
    }),
    () => {
      actions.toggle();
    }
  );
  const root = node("div", { class: "checklist" }, beacon, main);
  let firstItem: HTMLElement | undefined;
  let filled = false;
  let beaconWidth = 0;
  let draws = 0;
  let current: Checklist | undefined;
  let corner: Corner | undefined;

  const focusLater = (target: HTMLElement) => {
    later(signal, 300, () => {
      if (target.isConnected) {
        holdFocus(signal, target);
      }
    });
    return target;
  };
  const drawItem = (item: Fields, index: number, list: Checklist) => {
    const items = itemsOf(list);
    const isDone = item.state === "complete";
    const sequential = Boolean(list.data.is_sequential);
    const waiting = listOf(item.depends_on).flatMap((id) => {
      const other = items.find((entry) => entry.id === id);
      return other?.state === "incomplete" ? [String(other.label)] : [];
    });
    const isLocked = sequential && waiting.length > 0 && !isDone;
    const tasks = listOf(item.actions).map(fieldsOf);
    const opens = tasks.some(
      ({ attributes }) => fieldsOf(attributes).action_type === "redirect"
    );
    const state = isDone ? "completed" : "incomplete";
    const names = [
      "item",
      isDone ? "completed" : "",
      isLocked ? "locked" : "",
      item.actions && tasks.length === 0 ? "actionless" : "",
    ];
    const accent = textOf(fieldsOf(list.data.styles).beacon_background_color);
    const isExpanded = list.view === "expanded";
    const entry = node(
      "li",
      {
        "aria-disabled": isLocked ? "true" : null,
        class: names.filter(Boolean).join(" "),
        role: opens ? "link" : "button",
        tabindex: isExpanded ? 0 : -1,
        type: opens ? "" : "button",
      },
      node(
        "a",
        {},
        node(
          "span",
          { class: "checkmark" },
          node(
            "span",
            { class: sequential && !isDone ? "sequential-label" : null },
            String(index + 1)
          ),
          icon(16, paths.check, "#fff")
        ),
        node(
          "p",
          {},
          textOf(item.label),
          node(
            "span",
            { class: "sr-only" },
            isLocked
              ? ` - locked, complete ${waiting.join(", ")} first`
              : ` - ${state}`
          )
        ),
        icon(16, paths.arrow, accent || "#039be5")
      )
    );
    if (!isLocked) {
      onPress(entry, () => {
        if (current?.view === "expanded") {
          actions.start(item);
        }
      });
    }
    return entry;
  };
  const drawHeader = (list: Checklist, share: string, isCongrats: boolean) => {
    const text = fieldsOf(list.data.text_tokens);
    const styles = fieldsOf(list.data.styles);
    if (isCongrats) {
      const done = share === "100%";
      return node(
        "div",
        { class: "checklist-header checklist-congrats" },
        node(
          "div",
          { class: "header-content" },
          node("span", { class: "emoji" }, drawSuccess(styles)),
          node("h1", {}, textOf(text.completion_title) || "Congratulations!"),
          node(
            "p",
            {},
            textOf(text.completion_text) ||
              "You’ve completed the first few steps. You can always come back if you need more help."
          )
        ),
        press(
          node(
            "button",
            { class: "dismiss-link", tabindex: 0, type: "button" },
            textOf(text.completion_dismiss_text) || "I'm done"
          ),
          () => actions.dismiss(done || isCongrats)
        )
      );
    }
    const bar = node("span", {
      class:
        share === "100%"
          ? "progress-bar-complete progress-bar-done"
          : "progress-bar-complete",
    });
    place(bar, {
      "background-color": textOf(styles.beacon_background_color) ?? "",
      width: share,
    });
    const minimize = node(
      "div",
      {
        "aria-controls": "appcues-checklist-main",
        "aria-expanded": "true",
        "aria-label": "Minimize checklist",
        class: "minimize",
        role: "button",
        tabindex: 0,
      },
      node(
        "div",
        { "aria-hidden": "true" },
        icon(16, paths.down, textOf(styles.custom_font_color) || "#999")
      )
    );
    press(minimize, () => {
      actions.minimize();
      focusLater(beacon);
    });
    return node(
      "div",
      { class: "checklist-header" },
      node(
        "div",
        { class: "header-content" },
        node(
          "h1",
          { class: "title" },
          textOf(text.header_text) || "Getting Started"
        ),
        node(
          "div",
          { class: "desc" },
          textOf(text.description_text) || "Here are a few things to do first."
        ),
        node(
          "div",
          { class: "progress-container" },
          node("span", { class: "completed-caption" }, share),
          node("span", { class: "progress-bar" }, bar)
        )
      ),
      list.view === "expanded" ? focusLater(minimize) : null
    );
  };
  const drawQuestion = (text: Fields, done: boolean) => {
    const cancel = press(
      node(
        "a",
        {
          class: "button-default alt cancel-dismiss",
          role: "button",
          tabindex: 0,
          type: "button",
        },
        textOf(text.dismiss_cancel_text) || "Keep it"
      ),
      () => {
        actions.keep();
        if (firstItem) {
          focusLater(firstItem);
        }
      }
    );
    const confirm = press(
      node(
        "a",
        {
          class: "button-default",
          role: "button",
          tabindex: 0,
          type: "button",
        },
        node("strong", {}, "×"),
        " ",
        textOf(text.dismiss_confirm_text) || "Dismiss it"
      ),
      () => {
        actions.dismiss(done);
      }
    );
    return node(
      "div",
      { class: "dismiss-container" },
      node(
        "div",
        { class: "content-container" },
        node(
          "div",
          { class: "dismiss-content" },
          node(
            "div",
            { class: "dismiss-text" },
            textOf(text.dismiss_prompt_text) ||
              "Are you sure you want to dismiss this list?"
          ),
          node(
            "div",
            { class: "button-container" },
            node("div", { class: "button-row" }, focusLater(cancel), confirm)
          )
        )
      )
    );
  };

  const drawMain = (list: Checklist, share: string) => {
    const { data } = list;
    const text = fieldsOf(data.text_tokens);
    const done = share === "100%" || itemsOf(list).length === 0;
    const isCongrats =
      data.progress_state === "shown_manually"
        ? done
        : data.progress_state === "completed";
    const items = itemsOf(list).map((item, index) =>
      drawItem(item, index, list)
    );
    [firstItem] = items;
    const isOpen = list.view === "expanded";
    const isRight = fieldsOf(data.styles).position === "Bottom Right";
    const skip =
      (data.is_dismissable ?? true) && isOpen && !isCongrats && !list.confirming
        ? press(
            node(
              "button",
              {
                class: isRight ? "skip-link left" : "skip-link",
                tabindex: 0,
                type: "button",
              },
              textOf(text.dismiss_text) || "No thanks"
            ),
            () => {
              actions.ask();
            }
          )
        : null;
    main.classList.toggle("expanded", isOpen);
    main.replaceChildren(
      node(
        "div",
        { class: "checklist-container" },
        drawHeader(list, share, isCongrats),
        node(
          "div",
          {
            class: list.confirming
              ? "checklist-body show-confirm"
              : "checklist-body",
          },
          list.confirming
            ? drawQuestion(text, done)
            : node("ul", { class: "items" }, ...items)
        ),
        node("div", { class: "checklist-footer" }, skip)
      )
    );
  };
  const drawBeacon = (list: Checklist, share: string, left: number) => {
    const styles = fieldsOf(list.data.styles);
    const text = textOf(fieldsOf(list.data.text_tokens).beacon_text);
    const color = textOf(styles.beacon_text_color) ?? "";
    const caption = text || "Get Started";
    beacon.setAttribute(
      "aria-expanded",
      list.view === "expanded" ? "true" : "false"
    );
    beacon.setAttribute(
      "aria-label",
      `${caption} ${left} items remaining, ${share} complete`
    );
    beacon.classList.toggle("right", styles.position === "Bottom Right");
    const background = textOf(styles.beacon_background_color) ?? "";
    place(beacon, { "background-color": background });
    label.textContent = caption;
    badge.textContent = String(left);
    place(label, { color });
    place(badge, { color: background });
    const mark = node("div", { class: "icon" });
    place(mark, { color });
    beacon.replaceChildren(
      node(
        "div",
        { "aria-hidden": "true" },
        mark,
        icon(20, paths.done, color || "#FFFFFF"),
        label,
        badge
      )
    );
  };

  const fit = () => {
    if (!current || current.status !== "showing") {
      return;
    }
    const styles = fieldsOf(current.data.styles);
    const bottom = corner
      ? corner.y
      : edge + Number(styles.beacon_vertical_offset || 0);
    if (beacon.isConnected && draws > 1) {
      beaconWidth = Math.ceil(beacon.getBoundingClientRect().width + 18);
    }
    if (current.view === "expanded") {
      const room = window.innerHeight - bottom;
      frame.style.removeProperty("transition");
      // The list may use the height of its frame, so measure it with all the room.
      place(frame, { height: `${room}px`, width: `${width}px` });
      const needed =
        main.getBoundingClientRect().height +
        spaceAround +
        (beacon.isConnected ? beaconSpace : 0);
      place(frame, { height: `${Math.ceil(Math.min(needed, room))}px` });
      return;
    }
    place(frame, {
      height: `${collapsedHeight}px`,
      transition: "all 0s linear 1s",
    });
    if (beaconWidth) {
      place(frame, { width: `${beaconWidth}px` });
    }
  };
  const draw = (list: Checklist, place_?: Corner) => {
    current = list;
    corner = place_;
    const { data } = list;
    const styles = fieldsOf(data.styles);
    const isRight = styles.position === "Bottom Right";
    holder.className = isRight ? "apcl-right" : "apcl-left";
    holder.classList.toggle("first-view", list.view === "first");
    const across = Number(styles.beacon_horizontal_offset || 0);
    const start = list.view === "first" ? offscreen : edge;
    place(holder, {
      bottom: `${corner ? corner.y : edge + Number(styles.beacon_vertical_offset || 0)}px`,
      [isRight ? "right" : "left"]: `${corner ? corner.x : start + across}px`,
    });
    const text = fieldsOf(data.text_tokens);
    frame.title = textOf(text.header_text) || "Getting Started";
    const items = itemsOf(list);
    const left = items.filter(
      ({ state }) => state && state !== "complete"
    ).length;
    const done = items.length - left;
    const share = `${Math.floor((done / items.length) * 100) || 0}%`;
    root.hidden = list.status !== "showing";
    if (list.status === "showing") {
      draws += 1;
    }
    if (styles.type !== "beacon" || corner) {
      beacon.remove();
    } else if (!beacon.isConnected) {
      root.prepend(beacon);
    }
    drawBeacon(list, share, left);
    drawMain(list, share);
    requestAnimationFrame(fit);
  };

  return {
    close() {
      holder.remove();
    },
    draw(list: Checklist, at?: Corner) {
      draw(list, at);
      if (filled) {
        return;
      }
      filled = true;
      const styles = fieldsOf(list.data.styles);
      const fonts = textOf(styles.font_url);
      const sheets = [checklistSheet, styling, accountRules(styles)];
      fillFrame(frame, sheets, [root], (target) => {
        if (fonts) {
          target.head.append(node("link", { href: fonts, rel: "stylesheet" }));
        }
        fit();
      });
      document.addEventListener(
        "click",
        ({ target }) => {
          const isOwn =
            target !== null &&
            "nodeName" in target &&
            target.nodeName === "APPCUES-EXPERIENCE-CONTAINER";
          if (!isOwn && !corner) {
            actions.leave();
          }
        },
        { signal }
      );
      window.addEventListener("resize", fit, { signal });
    },
    holder,
  };
};
export type ChecklistView = ReturnType<typeof createChecklistView>;
