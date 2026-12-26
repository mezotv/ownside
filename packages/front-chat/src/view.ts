import { every } from "@ownside/core/client";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";

import { createComposer } from "./composer.js";
import {
  createDetails,
  createEmailBar,
  createEmailSheet,
  needsDetails,
} from "./contact-forms.js";
import { labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { markRead } from "./conversation.js";
import {
  createHeader,
  createIntro,
  createPrivacy,
  createRestartDialog,
} from "./header.js";
import { createHelp } from "./help.js";
import { createEnded, createHistory } from "./history.js";
import { icon } from "./icons.js";
import {
  createBadge,
  createLauncher,
  createPush,
  createToast,
} from "./outside.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";
import { isOpenThread, threadMounted, windowMounted } from "./session.js";
import { isShown, refreshed } from "./state.js";
import { styles } from "./styles.js";
import { createThread } from "./thread.js";
import { createViewportFit } from "./viewport.js";
import { hostId, minute } from "./wire.js";

const layer = 99_999_999;
const phoneWidth = 685;
/** Phones and tablets get the full screen in every orientation. An iPad reports itself as a Mac. */
const isHandheld = () =>
  /Android|Mobi|iP(?:ad|hone|od)/u.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
const isFull = () => window.innerWidth <= phoneWidth || isHandheld();
const expandedTallWidth = 1450;
const usualSpacing = 20;
/** Page heights below which the window takes all the room there is. */
const roomy = { expanded: 760, standard: 690 };

/** Switch between the conversation and the help center. */
const createTabs = (context: Context): Part => {
  const node = element("div", { class: "fc-tabs", role: "tablist" });
  const fill = redraws(node);
  const draw = () => {
    const { page, settings } = context.state;
    const labels = labelsOf(context);
    const help = page.name === "help";
    node.hidden = !settings?.knowledgeBase;
    fill([help, labels.chatTab, labels.helpTab], () =>
      [
        { active: !help, label: labels.chatTab, name: "chat", page: "main" },
        { active: help, label: labels.helpTab, name: "book", page: "help" },
      ].map(({ active, label, name, page: target }) => {
        const picture =
          name === "chat"
            ? icon("chat", 20)
            : icon("book", 20, active ? "Knowledge Base Filled" : undefined);
        const tab = element(
          "button",
          {
            "aria-selected": String(active),
            class: "fc-tab",
            role: "tab",
            type: "button",
          },
          element("span", { class: "fc-tab-icon" }, picture),
          label
        );
        tab.addEventListener("click", () => {
          context.state.page = { name: target === "help" ? "help" : "main" };
          context.render();
        });
        return tab;
      })
    );
  };
  return { draw, node };
};

/** Mount the widget, and draw it again whenever something changes. */
export const createView = (context: Context, colorScheme?: string) => {
  const { lifetime } = context;
  const host = createHost({ id: hostId, styles, zIndex: layer });
  if (colorScheme && CSS.supports("color-scheme", colorScheme)) {
    host.element.style.colorScheme = colorScheme;
  }
  const help = createHelp(context);
  const thread = createThread(context, help.open);
  const header = createHeader(context, isFull);
  const dialog = createRestartDialog(context);
  const privacy = createPrivacy(context);
  const composer = createComposer(context, () => needsDetails(context));
  const root = element("div", { class: "fc-root" });
  const parts = [
    createEmailSheet(context),
    header,
    createIntro(context, root),
    dialog,
    privacy,
    thread,
    createHistory(context),
    help,
    createDetails(context),
    createEmailBar(context),
    composer,
    createEnded(context),
    createTabs(context),
  ];
  const panel = element(
    "section",
    { "aria-modal": "false", class: "fc-window", hidden: true, role: "dialog" },
    ...parts.map(({ node }) => node)
  );
  const outside = [
    createToast(context),
    createPush(context),
    createBadge(context),
    createLauncher(context),
  ];
  root.append(panel, ...outside.map(({ node }) => node));
  host.root.append(root);
  const viewport =
    context.setup.appearance.shouldResizeViewport === true
      ? createViewportFit(
          root,
          () => isFull() && isShown(context.state),
          lifetime
        )
      : undefined;
  let greeted: AbortController | undefined;
  let mounted = "";
  let open = false;
  let touched = false;

  // The account learns once on each page that its widget is in use.
  root.addEventListener("click", () => {
    if (!touched) {
      touched = true;
      void context.api.post("/widget_initialized", undefined, {
        lasting: true,
      });
    }
  });

  const place = () => {
    const { expanded, inset, settings } = context.state;
    if (!settings) {
      return;
    }
    const full = isFull();
    const bottom = settings.bottom + inset.bottom;
    const least =
      (expanded ? roomy.expanded : roomy.standard) + bottom - usualSpacing;
    const tall =
      window.innerHeight <= least ||
      (expanded && window.innerWidth <= expandedTallWidth);
    const flags = {
      "data-fade": context.activity.intro === undefined,
      "data-fresh": refreshed(context.state),
      "data-full": full,
      "data-left": settings.left,
      "data-tall": tall && !full,
      "data-webview": settings.webview,
      "data-wide": expanded && !full,
    };
    for (const [name, on] of Object.entries(flags)) {
      root.toggleAttribute(name, on);
    }
    const side = settings.side + (settings.left ? inset.left : inset.right);
    root.style.setProperty("--fc-bottom", `${bottom}px`);
    root.style.setProperty("--fc-side", `${side}px`);
    root.style.setProperty(
      "--fc-on",
      settings.blackSecondary ? "rgba(0,0,0,.7)" : "#fff"
    );
    host.setTheme({ accent: settings.color });
    panel.setAttribute("aria-label", settings.heading);
  };
  /** Tell the session which parts came on screen with this drawing. */
  const announce = (shown: boolean) => {
    if (shown && greeted !== context.session) {
      greeted = context.session;
      windowMounted(context);
    }
    if (!shown) {
      thread.leave();
    }
    const next = isOpenThread(context) ? context.state.phase : "";
    if (next !== mounted) {
      const changed = mounted !== "";
      mounted = next;
      if (next) {
        threadMounted(context, changed);
      }
    }
    if (next) {
      markRead(context);
    }
  };
  const draw = () => {
    const shown = isShown(context.state);
    const { page } = context.state;
    place();
    host.element.lang = context.state.settings?.locale ?? "";
    thread.node.hidden = page.name !== "main" && page.name !== "past";
    // The new look has the notice below the messages.
    const before = refreshed(context.state)
      ? thread.node.nextSibling
      : thread.node;
    if (privacy.node.nextSibling !== before && privacy.node !== before) {
      if (before) {
        before.before(privacy.node);
      } else {
        panel.append(privacy.node);
      }
    }
    panel.hidden = !shown;
    if (shown) {
      for (const part of parts) {
        if (part !== thread) {
          part.draw();
        }
      }
      // The thread scrolls in the space that the other parts leave.
      thread.draw();
    }
    for (const part of outside) {
      part.draw();
    }
    if (shown && !open) {
      composer.focus();
    }
    open = shown;
    viewport?.draw();
    announce(shown);
  };
  let waiting = false;
  const render = () => {
    if (waiting || lifetime.aborted) {
      return;
    }
    waiting = true;
    queueMicrotask(() => {
      waiting = false;
      if (!lifetime.aborted) {
        draw();
      }
    });
  };
  window.addEventListener("resize", render, { signal: lifetime });
  every(lifetime, minute, render);
  lifetime.addEventListener("abort", host.dispose, { once: true });
  return { render };
};
