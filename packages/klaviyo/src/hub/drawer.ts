import { later } from "@ownside/core/client";
import { element } from "@ownside/widget/dom";
import { rememberFocus, trapFocus } from "@ownside/widget/focus";

import { nextNumber } from "../forms/ids.js";
import { nestedController } from "../forms/scope.js";
import type { Hub, PageContext } from "./context.js";
import { live } from "./live.js";
import { lockPage } from "./page-lock.js";
import { box, heading, hidden, iconButton, spinner } from "./parts.js";
import type { Entry, Router } from "./router.js";
import { findRoute, routeClass } from "./routes.js";
import type { Route } from "./routes.js";
import { activeTab, buildTabs, listTabs } from "./tabs.js";

const slideTime = 250;
const pageTime = 300;
const phoneWidth = 480;

const isPhone = () => window.innerWidth <= phoneWidth;

export interface DrawerParts {
  /** Whether the visitor has a message that they did not read. */
  hasNews: () => boolean;
  hub: Hub;
  isChatOnly: () => boolean;
  /** Whether the login of the store is still under way. */
  isWaiting: () => boolean;
  /** What gets the focus back when nothing had it before. */
  readFallback: () => HTMLElement | undefined;
  router: Router;
  routes: readonly Route[];
}

const covers = (above: Route | undefined, below: Route | undefined) =>
  Boolean(below && above?.parents?.includes(below.pattern));

/** The panel with the pages of the hub. Its elements exist only while it is open. */
export class Drawer {
  private readonly parts: DrawerParts;
  private controller: AbortController | undefined;
  private drawer: HTMLElement | undefined;
  private content = element("div");
  private header = element("div", { class: "kl-hub-drawer__header" });
  private page: { controller: AbortController; node: HTMLElement } | undefined;
  private title: string | undefined;

  constructor(parts: DrawerParts) {
    this.parts = parts;
  }

  get isOpen() {
    return this.controller !== undefined;
  }

  private get side() {
    const { positionOnDesktop } = this.parts.hub.settings.section("layout");
    return positionOnDesktop === "left" ? "left" : "right";
  }

  private get isFloating() {
    const { modalType } = this.parts.hub.settings.section("layout");
    return modalType === "floating" && !isPhone();
  }

  /** How the drawer appears and what it looks like. */
  private classes() {
    if (isPhone()) {
      return ["k-sheet"];
    }
    const { side } = this;
    const place = String(
      this.parts.hub.settings.section("widget").positionOnDesktop ??
        "bottom-end"
    );
    const sideOfLauncher = ["left", "bottom-start"].includes(place)
      ? "left"
      : "right";
    return [
      `k-${side}`,
      ...(this.isFloating ? ["k-floating"] : []),
      ...(this.isFloating && sideOfLauncher === side
        ? ["k-grows", `k-grow-${place}`]
        : []),
      ...(this.isFloating && this.parts.isChatOnly() ? ["k-window"] : []),
    ];
  }

  open() {
    if (this.controller) {
      return;
    }
    const { hub, isChatOnly, readFallback } = this.parts;
    const controller = nestedController(hub.signal);
    this.controller = controller;
    const isModal = !(this.isFloating && isChatOnly());
    const notice = `k-notice-${nextNumber()}`;
    this.content = element("div");
    this.header = element("div", { class: "kl-hub-drawer__header" });
    const drawer = element(
      "div",
      {
        "aria-describedby": notice,
        "aria-modal": isModal ? "true" : undefined,
        role: "dialog",
        tabindex: -1,
      },
      hidden(hub.say("customerHub.aria.announcement.hubOpened_Wp9Lq"), notice),
      this.header,
      box("kl-hub-drawer__content", this.content)
    );
    this.drawer = drawer;
    const veil = box(`kl-hub-modal-veil${isModal ? "" : " k-through"}`, drawer);
    const portal = element("div", {}, veil);
    const restore = rememberFocus();
    const hadFocus = document.activeElement !== document.body;
    this.mount();
    document.body.append(portal);
    // The first styles have to apply before the ones that the drawer moves to.
    drawer.getBoundingClientRect();
    if (isModal) {
      veil.classList.add("kl-hub-modal-veil--opened");
    }
    drawer.classList.add("k-open");
    this.focusClose();
    // A new address takes the focus away after this.
    later(controller.signal, 0, () => {
      if (document.activeElement === document.body) {
        this.focusClose();
      }
    });
    const release = this.hold(portal, drawer, isModal);
    veil.addEventListener("pointerdown", ({ target }) => {
      if (isModal && target === veil) {
        hub.close();
      }
    });
    drawer.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        hub.close();
      }
    });
    controller.signal.addEventListener(
      "abort",
      () => {
        release();
        this.controller = undefined;
        this.drawer = undefined;
        this.page?.controller.abort();
        this.page = undefined;
        drawer.classList.remove("k-open");
        veil.classList.remove("kl-hub-modal-veil--opened");
        portal.setAttribute("inert", "");
        if (hub.signal.aborted) {
          portal.remove();
          return;
        }
        later(
          hub.signal,
          drawer.classList.contains("k-grows") ? pageTime : slideTime,
          () => portal.remove()
        );
        hub.signal.addEventListener("abort", () => portal.remove(), {
          once: true,
        });
        if (hadFocus) {
          restore();
        } else {
          requestAnimationFrame(() => readFallback()?.focus());
        }
      },
      { once: true }
    );
  }

  /** A modal drawer keeps the visitor away from the rest of the page. */
  // oxlint-disable-next-line class-methods-use-this -- Only the drawer holds the page.
  private hold(portal: HTMLElement, drawer: HTMLElement, isModal: boolean) {
    if (!isModal) {
      return () => {
        // The page stays usable.
      };
    }
    const untrap = trapFocus(drawer);
    const unlock = lockPage();
    const covered = [...document.body.children].filter(
      (node) =>
        node !== portal &&
        !node.classList.contains("k-toasts") &&
        !node.hasAttribute("aria-hidden") &&
        !["LINK", "SCRIPT", "STYLE"].includes(node.tagName)
    );
    for (const node of covered) {
      node.setAttribute("aria-hidden", "true");
    }
    return () => {
      untrap();
      for (const node of covered) {
        node.removeAttribute("aria-hidden");
      }
      unlock();
    };
  }

  close() {
    this.controller?.abort();
  }

  private focusClose() {
    this.header
      .querySelector<HTMLElement>("[data-k-close]")
      ?.focus({ preventScroll: true });
  }

  private get found() {
    const { path } = this.parts.router.current;
    return findRoute(this.parts.routes, path);
  }

  private drawHeader(context: PageContext | undefined) {
    const { hub, isChatOnly, router } = this.parts;
    const { data, path } = router.current;
    const route = this.found?.route;
    const id = `k-title-${nextNumber()}`;
    const back =
      route?.hidesBack || (path === "/chat" && isChatOnly())
        ? undefined
        : iconButton("back", hub.say("customerHub.aria.label.goBack"), () =>
            hub.back()
          );
    const close = iconButton(
      "close",
      hub.say("customerHub.aria.label.closeDialog"),
      () => hub.close()
    );
    close.dataset.kClose = "";
    const tab = activeTab(listTabs(hub, isChatOnly()), path)?.label;
    const title =
      this.title ?? (route?.title ? hub.say(route.title, data) : undefined);
    const hadFocus = this.header.contains(document.activeElement);
    this.header.replaceChildren(
      ...(back ? [back] : []),
      element(
        "div",
        { class: "k-title" },
        title
          ? heading(4, title, { className: "k-clip", id })
          : hidden(
              tab ?? hub.say("customerHub.aria.label.accountDialog_Qm7Vd"),
              id
            )
      ),
      ...(context && route?.menu ? [route.menu(context)] : []),
      close
    );
    if (hadFocus) {
      close.focus({ preventScroll: true });
    }
    this.drawer?.setAttribute("aria-labelledby", id);
  }

  /** Show the page for the current path. */
  show(before?: Entry) {
    if (this.controller) {
      this.mount(before);
    }
  }

  private mount(before?: Entry) {
    const { controller, drawer } = this;
    const { hub, router } = this.parts;
    const { data, path } = router.current;
    const { found } = this;
    if (!controller || !drawer || !found) {
      return;
    }
    const own = nestedController(controller.signal);
    this.title = undefined;
    const context: PageContext = {
      data,
      hub,
      live: (queries, draw) => live(own.signal, queries, draw),
      parts: found.parts,
      path,
      setTitle: (title) => {
        if (!own.signal.aborted && title !== this.title) {
          this.title = title;
          this.drawHeader(context);
        }
      },
      signal: own.signal,
    };
    const classes = [
      "atlas-drawer kl-hub-drawer",
      routeClass(path),
      ...this.classes(),
      ...(drawer.classList.contains("k-open") ? ["k-open"] : []),
    ];
    drawer.className = classes.join(" ");
    const { page: old } = this;
    const scroll = element("div", { class: "k-scroll" });
    const node = box("k-page", scroll);
    this.page = { controller: own, node };
    const { isWaiting } = this.parts;
    scroll.append(isWaiting() ? spinner() : found.route.draw(context));
    const bar = isWaiting() ? undefined : this.drawBar(own.signal);
    if (bar) {
      node.append(bar);
    }
    this.content.append(node);
    this.drawHeader(context);
    if (old) {
      this.leave(old, node, before);
    }
  }

  private drawBar(signal: AbortSignal) {
    const { hasNews, hub, isChatOnly, router } = this.parts;
    const { data, path } = router.current;
    if (!this.found?.route.tabs || data.hideTabs || isChatOnly()) {
      return;
    }
    const tabs = listTabs(hub, false);
    // A visitor who came from the questions uses the whole height for the chat.
    return path === "/chat" && tabs.some((tab) => tab.path === "/faq")
      ? undefined
      : buildTabs(hub, tabs, path, { hasNews, signal });
  }

  private leave(
    old: { controller: AbortController; node: HTMLElement },
    fresh: HTMLElement,
    before: Entry | undefined
  ) {
    const { hub, routes, router } = this.parts;
    old.controller.abort();
    if (!before) {
      old.node.remove();
      return;
    }
    const earlier = findRoute(routes, before.path)?.route;
    const { route } = this.found ?? {};
    old.node.setAttribute("aria-hidden", "true");
    if (covers(route, earlier) && router.current.path !== before.path) {
      fresh.classList.add("k-over", "k-from-right");
    } else if (covers(earlier, route)) {
      old.node.classList.add("k-over", "k-to-right");
    } else {
      old.node.classList.add("k-to-back");
    }
    later(hub.signal, pageTime, () => {
      const hadFocus = old.node.contains(document.activeElement);
      old.node.remove();
      fresh.classList.remove("k-over", "k-from-right");
      if (hadFocus) {
        this.drawer?.focus({ preventScroll: true });
      }
    });
  }
}
