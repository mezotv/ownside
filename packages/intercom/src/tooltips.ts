import { every, later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { isFields, listOf, parseValue, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { openTooltip } from "@ownside/widget/tooltip";

import { idOf, rowsOf } from "./data.js";
import { predicateCheck } from "./matching.js";
import { findByText, findElement, isVisible } from "./page.js";
import type { Services } from "./services.js";
import { content } from "./ui.js";

const clickTrigger = 1;
const useElement = 2;
const hideOnOpen = 1;
const viewedKey = "intercom.viewed-tooltips";
export const receivedKey = "intercom.lastTooltipsReceivedAt";

const readViewed = () =>
  listOf(parseValue(readStorage("localStorage", viewedKey))).map(idOf);

interface Attached {
  close: () => void;
  open: () => void;
  release: () => void;
  target: HTMLElement;
}

/** Attach tooltips to the page elements that the workspace selected. */
export const createTooltips = (services: Services) => {
  const { labels, overlay, session, signal } = services;
  const viewed = new Set(readViewed());
  const attached = new Map<string, Attached>();
  let items: { check: () => boolean; group: string; tooltip: Fields }[] = [];

  const markViewed = (id: string, group: string) => {
    if (viewed.has(id)) {
      return;
    }
    viewed.add(id);
    writeStorage("localStorage", viewedKey, JSON.stringify([...viewed]));
    void session.read(`/tooltips/${id}/viewed`, { tooltip_group_id: group });
  };

  /** A small button in the page, beside the element that it explains. */
  const createIcon = (tooltip: Fields, target: HTMLElement) => {
    const icon = document.createElement("button");
    icon.id = `tooltip-anchor-${idOf(tooltip.id)}`;
    icon.type = "button";
    icon.textContent = tooltip.anchor_icon === "info" ? "i" : "?";
    icon.setAttribute("aria-label", labels.tooltip);
    const size = 12 + 4 * (Number(tooltip.anchor_size) || 0);
    Object.assign(icon.style, {
      background: textOf(tooltip.anchor_color) ?? "#1f2937",
      border: "0",
      borderRadius: "50%",
      color: "#fff",
      cursor: "pointer",
      font: `600 ${size - 5}px/1 system-ui,sans-serif`,
      height: `${size}px`,
      opacity: String((Number(tooltip.anchor_opacity) || 100) / 100),
      padding: "0",
      position: "absolute",
      width: `${size}px`,
      zIndex: "2147482000",
    });
    const place = () => {
      const box = target.getBoundingClientRect();
      icon.style.left = `${box.right + scrollX + 4 + (Number(tooltip.offset_x) || 0)}px`;
      icon.style.top = `${box.top + scrollY + (box.height - size) / 2 + (Number(tooltip.offset_y) || 0)}px`;
    };
    document.body.append(icon);
    place();
    return { icon, place };
  };

  const attach = (tooltip: Fields, group: string, target: HTMLElement) => {
    const id = idOf(tooltip.id);
    const own =
      tooltip.anchor_type === useElement
        ? undefined
        : createIcon(tooltip, target);
    const anchor = own?.icon ?? target;
    const previous = anchor.getAttribute("aria-expanded");
    const listening = new AbortController();
    let view: ReturnType<typeof openTooltip> | undefined;
    let cancel: (() => void) | undefined;
    const close = () => {
      cancel?.();
      view?.dispose();
      view = undefined;
      anchor.setAttribute("aria-expanded", "false");
    };
    const leave = () => {
      cancel?.();
      cancel = later(signal, 250, close);
    };
    const open = () => {
      cancel?.();
      if (view) {
        return;
      }
      for (const other of attached.values()) {
        other.close();
      }
      const opened = openTooltip(overlay(), anchor, content(tooltip.blocks), {
        closeLabel: labels.dismiss,
        dismissible: true,
        label: labels.tooltip,
        onAnchorLost: close,
        onDismiss: close,
      });
      view = opened;
      anchor.setAttribute("aria-expanded", "true");
      markViewed(id, group);
      if (tooltip.trigger_type !== clickTrigger) {
        opened.element.addEventListener("mouseenter", () => cancel?.());
        opened.element.addEventListener("mouseleave", leave);
      }
    };
    const options = { signal: listening.signal };
    if (tooltip.trigger_type === clickTrigger) {
      anchor.addEventListener(
        "click",
        (event) => {
          // The click must not reach the listener that closes every tooltip.
          event.stopPropagation();
          if (view) {
            close();
          } else {
            open();
          }
        },
        options
      );
    } else {
      anchor.addEventListener("mouseenter", open, options);
      anchor.addEventListener("focus", open, options);
      anchor.addEventListener("mouseleave", leave, options);
      anchor.addEventListener("blur", leave, options);
    }
    if (own) {
      window.addEventListener("resize", own.place, options);
    }
    anchor.setAttribute("aria-expanded", "false");
    attached.set(id, {
      close,
      open,
      release() {
        listening.abort();
        cancel?.();
        view?.dispose();
        if (own) {
          own.icon.remove();
        } else if (previous === null) {
          anchor.removeAttribute("aria-expanded");
        } else {
          anchor.setAttribute("aria-expanded", previous);
        }
        attached.delete(id);
      },
      target,
    });
  };

  const hidden = new Set(viewed);
  const update = () => {
    const taken = new Set<HTMLElement>();
    for (const { check, group, tooltip } of items) {
      const id = idOf(tooltip.id);
      const target = tooltip.is_using_text_selector
        ? findByText(textOf(tooltip.text_selector) ?? "")
        : findElement(textOf(tooltip.css_selector) ?? "");
      const seen = tooltip.display_behavior === hideOnOpen && hidden.has(id);
      const wanted =
        !seen && check() && isVisible(target) && !taken.has(target);
      const current = attached.get(id);
      if (current && (!wanted || current.target !== target)) {
        current.release();
      }
      if (wanted) {
        taken.add(target);
        if (!attached.has(id)) {
          attach(tooltip, group, target);
        }
      }
    }
  };
  const clear = () => {
    for (const { release } of attached.values()) {
      release();
    }
  };
  signal.addEventListener("abort", clear, { once: true });
  let started = false;
  return {
    clear,
    set(groups: readonly Fields[]) {
      items = groups.flatMap((group) =>
        rowsOf(group.tooltips).map((tooltip) => {
          const { url_predicates: rules } = tooltip;
          return {
            check: predicateCheck(
              isFields(rules) ? rules.predicates : undefined
            ),
            group: idOf(group.id),
            tooltip,
          };
        })
      );
      if (!items.length) {
        clear();
        return;
      }
      writeStorage("localStorage", receivedKey, String(Date.now()));
      if (!started) {
        started = true;
        window.addEventListener(
          "click",
          () => {
            for (const { close } of attached.values()) {
              close();
            }
          },
          { signal }
        );
        every(signal, 1000, update);
      }
      update();
    },
  };
};
