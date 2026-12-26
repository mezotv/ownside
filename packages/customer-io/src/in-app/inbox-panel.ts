import { isFlag, isText, readPath, textOf } from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";
import { quietly } from "@ownside/core/async";

import { readScheme } from "./color-scheme.js";
import { addStyles, addToBody, create, isWebAddress, styled } from "./dom.js";
import type { InboxStore } from "./inbox-store.js";
import type { Session } from "./session.js";
import { Theme, templateStyles } from "./template-theme.js";
import { renderTemplate } from "./template.js";
import type { Templates } from "./template.js";
import type { InboxAction, InboxMessage } from "./types.js";

const pageSize = 20;
const buttonId = "gist-inbox-button";
const panelId = "gist-inbox-panel";
const styles = `
#gist-inbox-button {
  align-items: center;
  border: 0;
  border-radius: 50%;
  box-shadow: 0 2px 8px rgb(0 0 0 / 15%);
  cursor: pointer;
  display: flex;
  height: 56px;
  justify-content: center;
  position: fixed;
  transition: transform 0.15s ease;
  width: 56px;
  z-index: 9998;
}
#gist-inbox-button:hover { transform: scale(1.05); }
#gist-inbox-button:active { transform: scale(0.93); }
#gist-inbox-button svg { height: 24px; width: 24px; }
#gist-inbox-button svg [fill]:not([fill="none"]) { fill: currentColor; }
#gist-inbox-badge {
  align-items: center;
  border-radius: 10px;
  box-sizing: border-box;
  display: flex;
  height: 20px;
  justify-content: center;
  min-width: 20px;
  padding: 0 6px;
  position: absolute;
  right: -4px;
  top: -4px;
}
#gist-inbox-panel {
  display: flex;
  flex-direction: column;
  max-height: min(600px, calc(100dvh - 120px));
  opacity: 0;
  overflow: hidden;
  pointer-events: none;
  position: fixed;
  transform: translateY(8px) scale(0.96);
  transition: opacity 0.2s ease, transform 0.25s ease-out;
  user-select: none;
  width: 400px;
  z-index: 9999;
}
#gist-inbox-panel.gist-inbox-panel--open {
  opacity: 1;
  pointer-events: auto;
  transform: none;
}
#gist-inbox-messages { flex: 1; overflow-y: auto; }
.gist-inbox-message-row {
  cursor: pointer;
  padding: 12px 16px;
  position: relative;
  transition: background-color 0.15s ease;
}
.gist-inbox-message-row:hover { background: var(--gist-inbox-hover); }
.gist-inbox-divider { height: 1px; }
.gist-inbox-seen-marker {
  height: 1px;
  left: 0;
  pointer-events: none;
  position: absolute;
  top: 50%;
  width: 1px;
}
#gist-inbox-load-more { height: 1px; }
@media (max-width: 424px) {
  #gist-inbox-panel {
    left: 12px !important;
    right: 12px !important;
    width: auto !important;
  }
}
${templateStyles}`;

/** The look of the inbox, as the account set it. */
interface InboxLook extends Fields {
  background: string;
  borderColor: string;
  cornerRadius: number;
  dividerColor: string;
  floatingIcon: { background: string; color: string; svg: string };
  hoverBackground: string;
  position?: string;
  shadow: { blur: number; color: string; offsetX: number; offsetY: number };
  unreadIndicator: {
    background: string;
    showAlert: boolean;
    text: {
      color: string;
      fontFamily: string;
      fontSize: number;
      fontWeight: number;
      lineHeight: number;
    };
  };
}

const isRecord = (value: Value): value is Fields =>
  Object.prototype.toString.call(value) === "[object Object]";
const merge = (base: Value, changes: Value): Value => {
  if (!isRecord(base) || !isRecord(changes)) {
    return changes === undefined ? base : changes;
  }
  const merged = { ...base };
  for (const [key, value] of Object.entries(changes)) {
    merged[key] = merge(base[key], value);
  }
  return merged;
};
const readLook = (branding: Fields | null, isDark: boolean) => {
  const look = readPath(branding, "patterns.inbox");
  const dark = isDark
    ? readPath(branding, "patterns.modes.dark.inbox")
    : undefined;
  // SAFETY: The message service sends the whole look or none.
  return (look ? merge(look, dark) : undefined) as InboxLook | undefined;
};

/** Corner of the page for the button, or for the panel above it. */
const placeAt = (position = "bottom-right", distance = "24px") => {
  const [vertical, horizontal] = [
    position.startsWith("top") ? "top" : "bottom",
    position.endsWith("left") ? "left" : "right",
  ];
  return `${vertical}: ${distance}; ${horizontal}: 24px;`;
};

const units: [
  limit: number,
  unit: Intl.RelativeTimeFormatUnit,
  size: number,
][] = [
  [60, "second", 1],
  [3600, "minute", 60],
  [86_400, "hour", 3600],
  [2_592_000, "day", 86_400],
  [31_536_000, "month", 2_592_000],
  [Infinity, "year", 31_536_000],
];
const isLocale = (value: string) => {
  try {
    return Intl.RelativeTimeFormat.supportedLocalesOf(value).length > 0;
  } catch {
    return false;
  }
};
/** Write a date as a distance, such as "3 hours ago". */
const formatAge = (value: string, locale: string) => {
  const age = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  const step = units.find(([limit]) => Math.abs(age) < limit);
  if (Number.isNaN(age) || !step) {
    return value;
  }
  const [, unit, size] = step;
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
    -Math.round(age / size),
    unit
  );
};

const behaviors = new Set([
  "dismiss",
  "openDeeplink",
  "openUrl",
  "performAction",
]);
const readAction = (data: Fields): InboxAction | undefined => {
  const { action, behavior, dismiss, name, newTab } = data;
  return isText(behavior) && behaviors.has(behavior)
    ? {
        action: textOf(action),
        behavior,
        dismiss: isFlag(dismiss) ? dismiss : undefined,
        name: textOf(name),
        newTab: isFlag(newTab) ? newTab : undefined,
      }
    : undefined;
};
/** A deep link can use the scheme of an app, but never one that runs code. */
const isSafeLink = (address: string) =>
  isWebAddress(address) ||
  (URL.canParse(address, location.href) &&
    !/^(?:javascript|data|vbscript):$/u.test(
      new URL(address, location.href).protocol
    ));

/** Messages for the panel, the most important first and then the newest. */
const listForPanel = (messages: InboxMessage[]) =>
  messages
    .filter(({ topics }) =>
      topics?.some((topic) => topic.startsWith("cio_inbox"))
    )
    .toSorted((one, other) => {
      const order =
        (one.priority ?? Number.MAX_SAFE_INTEGER) -
        (other.priority ?? Number.MAX_SAFE_INTEGER);
      return (
        order ||
        new Date(other.sentAt).getTime() - new Date(one.sentAt).getTime()
      );
    });

/** The inbox button of the account and the list that it opens. */
export class InboxPanel {
  #limit = pageSize;
  #observer: IntersectionObserver | undefined;
  #open = false;
  /** Rows in view that were opened, so that marking one unread lasts. */
  readonly #seen = new Set<string>();
  readonly #session: Session;
  #started = false;
  readonly #store: InboxStore;

  constructor(session: Session, store: InboxStore) {
    this.#session = session;
    this.#store = store;
  }

  /** Load the looks of the account, then show the button when it has messages. */
  readonly start = async () => {
    await this.#store.loadLooks();
    const { events, signal } = this.#session;
    if (this.#started || signal.aborted) {
      return;
    }
    this.#started = true;
    addStyles("gist-inbox-styles", styles);
    events.on("messageInboxUpdated", this.#render);
    events.on("colorSchemeChanged", () => this.refresh());
    matchMedia("(prefers-color-scheme: dark)").addEventListener(
      "change",
      () => this.refresh(),
      { signal }
    );
    signal.addEventListener(
      "abort",
      () => {
        this.hide();
        document.querySelector("#gist-inbox-styles")?.remove();
      },
      { once: true }
    );
    await this.refresh();
  };

  async refresh() {
    await this.#render(await this.#store.list());
  }

  hide() {
    this.#close();
    document.querySelector(`#${buttonId}`)?.remove();
    document.querySelector(`#${panelId}`)?.remove();
  }

  #close() {
    this.#open = false;
    this.#limit = pageSize;
    this.#observer?.disconnect();
    this.#observer = undefined;
    this.#seen.clear();
    document
      .querySelector(`#${panelId}`)
      ?.classList.remove("gist-inbox-panel--open");
  }

  readonly #render = async (stored: InboxMessage[]) => {
    const messages = listForPanel(stored);
    if (messages.length > 0) {
      await this.#store.loadLooks();
    }
    if (this.#session.signal.aborted) {
      return;
    }
    const branding = this.#store.readLook<Fields>("branding");
    const isDark =
      (readScheme(this.#session.config.colorScheme) ??
        (matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light")) === "dark";
    const look = readLook(branding, isDark);
    if (messages.length === 0 || !look) {
      this.hide();
      return;
    }
    const unread = messages.filter(({ opened }) => !opened).length;
    this.#renderButton(look, unread);
    if (this.#open) {
      // SAFETY: The theme is open data that every reader checks.
      const theme = new Theme(branding?.theme as Fields | undefined, isDark);
      this.#renderPanel(look, messages, theme);
    }
  };

  #renderButton(look: InboxLook, unread: number) {
    const { background, color, svg } = look.floatingIcon;
    const { showAlert, text, ...badge } = look.unreadIndicator;
    let button = document.querySelector<HTMLElement>(`#${buttonId}`);
    if (!button) {
      button = create("div", { id: buttonId });
      button.addEventListener("click", () => {
        if (this.#open) {
          this.#close();
        } else {
          this.#open = true;
          void this.refresh();
        }
      });
      addToBody(button, this.#session.signal);
    }
    button.style.cssText = `background: ${background}; color: ${color}; ${placeAt(look.position)}`;
    const icon = new DOMParser()
      .parseFromString(svg, "text/html")
      .querySelector("svg");
    button.replaceChildren(
      ...(icon ? [icon] : []),
      ...(unread > 0 && showAlert
        ? [
            styled(
              "span",
              { id: "gist-inbox-badge" },
              `background: ${badge.background}; color: ${text.color}; font: ${text.fontWeight} ${text.fontSize}px/${text.lineHeight} ${text.fontFamily};`,
              String(unread)
            ),
          ]
        : [])
    );
  }

  #renderPanel(look: InboxLook, messages: InboxMessage[], theme: Theme) {
    let panel = document.querySelector<HTMLElement>(`#${panelId}`);
    let list = panel?.querySelector<HTMLElement>("#gist-inbox-messages");
    if (!panel || !list) {
      list = create("div", { id: "gist-inbox-messages" });
      panel = create("div", { id: panelId }, list);
      addToBody(panel, this.#session.signal);
    }
    const { blur, color, offsetX, offsetY } = look.shadow;
    panel.style.cssText = `background: ${look.background}; border: 1px solid ${look.borderColor}; border-radius: ${look.cornerRadius}px; box-shadow: ${offsetX}px ${offsetY}px ${blur}px ${color}; --gist-inbox-hover: ${look.hoverBackground}; ${placeAt(look.position, "96px")}`;
    const { scrollTop } = list;
    const shown = messages.slice(0, this.#limit);
    const rows = shown.map((message) => this.#createRow(message, theme));
    const more = create("div", { id: "gist-inbox-load-more" });
    list.replaceChildren(
      ...rows.flatMap((row, index) =>
        index === 0
          ? [row]
          : [
              styled(
                "div",
                { className: "gist-inbox-divider" },
                `background: ${look.dividerColor}`
              ),
              row,
            ]
      ),
      ...(messages.length > shown.length ? [more] : [])
    );
    list.scrollTop = scrollTop;
    this.#watchRows(shown, rows, more);
    requestAnimationFrame(() => {
      if (this.#open) {
        panel.classList.add("gist-inbox-panel--open");
      }
    });
  }

  /** Open the messages that come into view, and load more at the end. */
  #watchRows(messages: InboxMessage[], rows: HTMLElement[], more: HTMLElement) {
    this.#observer?.disconnect();
    const markers = new Map(
      messages.map((message, index) => [
        rows[index]?.querySelector(".gist-inbox-seen-marker"),
        message,
      ])
    );
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        const message = markers.get(target);
        if (message && !isIntersecting) {
          this.#seen.delete(message.queueId);
        } else if (message && !this.#seen.has(message.queueId)) {
          this.#seen.add(message.queueId);
          if (!message.opened) {
            void quietly(this.#store.setOpened(message.queueId, true));
          }
        } else if (target === more && isIntersecting) {
          this.#limit += pageSize;
          void this.refresh();
        }
      }
    });
    for (const marker of markers.keys()) {
      if (marker) {
        observer.observe(marker);
      }
    }
    if (more.isConnected) {
      observer.observe(more);
    }
    this.#observer = observer;
  }

  #createRow(message: InboxMessage, theme: Theme) {
    const { properties = {}, queueId, type } = message;
    const wanted = textOf(properties.language);
    const fallback =
      this.#session.storage.read<string>("gist.web.userLocale") ??
      navigator.language;
    const locale = wanted && isLocale(wanted) ? wanted : fallback;
    const row = create(
      "div",
      { className: "gist-inbox-message-row" },
      renderTemplate(type, properties, {
        formatDate: (value) => formatAge(value, locale),
        onAction: (data) => this.#act(message, readAction(data)),
        templates: this.#store.readLook<Templates & Fields>("templates") ?? {},
        theme,
      }),
      create("div", { className: "gist-inbox-seen-marker" })
    );
    row.dataset.queueId = queueId;
    return row;
  }

  #act(message: InboxMessage, config: InboxAction | undefined) {
    if (!config) {
      return;
    }
    const { action, behavior, dismiss, newTab } = config;
    const opens = behavior === "openUrl" || behavior === "openDeeplink";
    if (opens && action && isSafeLink(action)) {
      if (newTab) {
        window.open(action, "_blank", "noopener");
      } else {
        location.href = action;
      }
    }
    if (behavior === "dismiss" || dismiss) {
      void this.#store.remove(message.queueId);
    }
    this.#session.events.dispatch("inboxMessageAction", {
      action: "clicked",
      actionConfig: config,
      message,
    });
  }
}
