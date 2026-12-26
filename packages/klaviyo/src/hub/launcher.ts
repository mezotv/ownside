import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { nestedController } from "../forms/scope.js";
import { readProduct } from "../recommendations/products.js";
import { newsSender, plainText, readMessage } from "./chat/message.js";
import { buildQuickStarters } from "./chat/quick-starters.js";
import { welcomeText } from "./chat/starters.js";
import type { Hub } from "./context.js";
import {
  drawBanner,
  drawBubble,
  drawFavorite,
  favoritesWidth,
} from "./expansions.js";
import { drawIcon } from "./icons.js";
import type { IconName } from "./icons.js";
import { cornerOf } from "./look.js";
import { Notices } from "./notices.js";
import type { Notice } from "./notices.js";
import { buildOffer } from "./offer.js";
import { box, picture } from "./parts.js";

const slideTime = 295;
const bounceTime = 250;
/** How long the greeting shows, with the time the button takes to shrink. */
const welcomeTime = 5700;
const welcomeKey = "klaviyoHideWidgetWelcomeMessage";
const welcomeId = -1;

interface Target {
  event: string;
  icon: IconName;
  label: string;
  path: string;
}
export interface LauncherParts {
  hub: Hub;
  isChatOnly: () => boolean;
  /** Whether this visitor may see the button at all. */
  isShown: () => boolean;
  open: (path: string) => void;
}

/** The button that opens the hub, and what it grows for. */
export class Launcher {
  private controller: AbortController | undefined;
  private readonly parts: LauncherParts;
  private readonly node = box("kl-hub-launcher-container k-reset");
  private readonly place: HTMLElement;
  private shown = "";

  constructor(place: HTMLElement, parts: LauncherParts) {
    this.parts = parts;
    this.place = place;
    const { positionOnDesktop } = parts.hub.settings.section("widget");
    const side = String(positionOnDesktop);
    this.node.classList.add(
      ["bottom-start", "left", "right"].includes(side)
        ? `k-at-${side}`
        : "k-at-bottom-end"
    );
    this.node.classList.toggle(
      "k-at-start",
      ["bottom-start", "left"].includes(side)
    );
  }

  /** What the button leads to. */
  private get target(): Target | undefined {
    const { hub, isChatOnly } = this.parts;
    const { chat: talk, say, session, settings } = hub;
    const { destination } = settings.section("widget");
    const favorites = settings.section("wishlists");
    const chat = {
      event: "Chat",
      icon: "chat",
      label: say("customerHub.aria.label.openChat"),
      path: settings.hasFaq && !talk.hasNews ? "/faq" : "/chat",
    } as const;
    if (isChatOnly()) {
      return chat;
    }
    if (
      destination === "FAVORITES" &&
      settings.isPersonal &&
      favorites.visibility !== "HIDE_ALL"
    ) {
      return {
        event: "Wishlist",
        icon: favorites.iconStyle === "PLUS" ? "plus" : "heart",
        label: say("customerHub.aria.label.openWishlist"),
        path: "/favorites",
      };
    }
    if (destination === "CHAT" && settings.showsChatTo(session.standing)) {
      return chat;
    }
    return settings.isPersonal
      ? {
          event: "For You",
          icon: "person",
          label: say("customerHub.aria.label.openForYou"),
          path: "/",
        }
      : undefined;
  }

  get button() {
    return (
      this.node.querySelector<HTMLElement>("button.kl-hub-launcher") ??
      undefined
    );
  }

  private visit(path: string, event: string) {
    const { hub, open } = this.parts;
    open(path);
    hub.reporter.track(`Customer Hub Clicked Hub Launcher ${event}`, {
      "View Source": "Hub Launcher",
    });
  }

  private dismissWelcome({ event }: Target) {
    if (event === "Chat") {
      this.parts.hub.session.write("welcomeMessageDismissed", "true");
    }
  }

  update(isOpen: boolean) {
    const { target } = this;
    if (isOpen || !target || !this.parts.isShown()) {
      this.controller?.abort();
      this.controller = undefined;
      this.node.remove();
      return;
    }
    if (this.controller) {
      this.redraw(true);
    } else {
      this.controller = nestedController(this.parts.hub.signal);
      this.begin(this.controller.signal);
    }
  }

  /** What changes the look of the button. */
  // oxlint-disable-next-line class-methods-use-this -- The launcher replaces it when it starts.
  private redraw: (isForced?: boolean) => void = () => {
    // Nothing shows yet.
  };

  private begin(signal: AbortSignal) {
    const { hub } = this.parts;
    const notices = new Notices(signal);
    const buttonPlace = box("k-reset k-launcher-place");
    const above = box("k-contents");
    this.node.classList.remove("k-bounce");
    this.node.replaceChildren(above, buttonPlace);
    this.shown = "";
    let drawing = nestedController(signal);
    this.redraw = (isForced = false) => {
      const { target } = this;
      if (!target) {
        return;
      }
      const starters =
        target.event === "Chat"
          ? buildQuickStarters(hub, () => {
              this.dismissWelcome(target);
              this.visit("/chat", "Chat");
            })
          : undefined;
      const { current, isLeaving, next } = notices;
      const state = JSON.stringify([
        target,
        Boolean(starters),
        hub.chat.hasNews,
        current,
        isLeaving,
        next?.kind,
      ]);
      if (state === this.shown && !isForced) {
        return;
      }
      this.shown = state;
      drawing.abort();
      drawing = nestedController(signal);
      above.replaceChildren(...(starters ? [starters] : []));
      buttonPlace.replaceChildren(
        ...this.draw(drawing.signal, target, notices).filter(
          (child) => child !== null && child !== undefined
        )
      );
    };
    notices.changes.listen(signal, () => this.redraw());
    hub.chat.changes.listen(signal, () => this.redraw());
    this.followChat(signal, notices);
    this.followShop(signal, notices);
    this.redraw(true);
    this.place.append(this.node);
  }

  /** The last message shows beside the button, or else the greeting. */
  private followChat(signal: AbortSignal, notices: Notices) {
    const { hub } = this.parts;
    const { chat, say, settings } = hub;
    const rules = settings.section("webChat");
    let last: number | undefined;
    let isGreeted = false;
    let greeting: AbortController | undefined;
    let showing: AbortController | undefined;
    const tell = (id: number, text: string, sender?: string) => {
      greeting?.abort();
      greeting = undefined;
      showing?.abort();
      showing = nestedController(signal);
      notices.add({ id, kind: "chat", sender, text });
      later(showing.signal, welcomeTime, () => {
        showing = undefined;
        if (id === welcomeId) {
          isGreeted = true;
          writeStorage("sessionStorage", welcomeKey, "true");
        }
        // oxlint-disable-next-line no-use-before-define -- The two call each other.
        look();
      });
    };
    const look = () => {
      if (chat.hasNews) {
        const message = readMessage(chat.ticket?.lastMessage);
        if (message.id && message.id !== last) {
          last = message.id;
          tell(
            message.id,
            plainText(message),
            newsSender(message, chat.agent, say)
          );
        }
      }
      const text = welcomeText(hub);
      const isDue =
        Boolean(text) &&
        !chat.isFinding &&
        !isGreeted &&
        !showing &&
        rules.welcomeMessagePopupEnabled !== false &&
        rules.visibility !== "HIDE_ALL" &&
        !readStorage("sessionStorage", welcomeKey);
      if (!isDue) {
        greeting?.abort();
        greeting = undefined;
      } else if (text && !greeting) {
        greeting = nestedController(signal);
        later(
          greeting.signal,
          (Number(rules.welcomeMessageDelay) || 0) * 1000,
          () => tell(welcomeId, text)
        );
      }
    };
    chat.changes.listen(signal, look);
    look();
  }

  /** Whether the visitor may see offers of the product of the page. */
  private get canOffer() {
    const { session, settings, store } = this.parts.hub;
    const rules = fieldsOf(settings.section("widget").addToCartPopoverSettings);
    if (rules.enabled !== true || !settings.sells) {
      return false;
    }
    if (session.standing !== "guest") {
      return fieldsOf(store.get("cartPopover").data).showPopover === true;
    }
    return ["ALL", "LOGGED_OUT"].includes(textOf(rules.visibility) ?? "ALL");
  }

  private followShop(signal: AbortSignal, notices: Notices) {
    const { hub } = this.parts;
    const allow = () => notices.allowOffers(this.canOffer);
    allow();
    hub.store.get("cartPopover").watch(signal, allow);
    hub.events.listen(signal, (event) => {
      if (event.type === "scroll-down") {
        notices.offerProduct(event.product);
      } else if (event.type === "scroll-up") {
        notices.withdraw();
      } else if (event.type === "favorite" && event.isQuiet) {
        notices.add({ kind: "favorites", product: readProduct(event.product) });
      }
    });
  }

  private draw(signal: AbortSignal, target: Target, notices: Notices): Child[] {
    const { hub } = this.parts;
    const { settings, shop } = hub;
    const widget = settings.section("widget");
    const { current, isLeaving, next } = notices;
    const open = (notice: Notice) => {
      if (notice.kind === "chat") {
        this.visit("/chat", "Chat");
      } else if (notice.kind === "favorites") {
        this.visit("/favorites", "Wishlist");
      } else {
        location.assign(shop.cartLink);
      }
    };
    const style = (node: HTMLElement) => {
      node.style.setProperty(
        "--k-launcher",
        settings.text("widget", "widgetColor") ?? "#000000"
      );
      node.style.setProperty(
        "--k-launcher-icon",
        settings.text("widget", "iconColor") ?? "#FFFFFF"
      );
      node.style.setProperty(
        "border-radius",
        `${cornerOf(widget.shape ?? "rounded")}px`
      );
      node.classList.toggle("k-leaves", isLeaving);
      return node;
    };
    if (current?.kind === "product") {
      const node = style(
        box(
          "kl-hub-launcher k-wide k-offers",
          buildOffer(hub, signal, current.product, {
            onAdded: () => notices.add({ kind: "cart" }),
            onClose: () => notices.dismiss(),
          })
        )
      );
      node.style.setProperty(
        "border-radius",
        `${cornerOf(widget.shape === "rounded" ? "curved" : widget.shape)}px`
      );
      return [next ? drawBubble(hub, next, () => open(next)) : undefined, node];
    }
    const image = settings.text("widget", "iconImageUrl");
    const content = (): Child[] => {
      if (current?.kind === "chat") {
        return [drawBanner(current.text, current.sender)];
      }
      if (current?.kind === "favorites") {
        return [drawFavorite(hub, signal, current)];
      }
      return [
        image
          ? picture(image, "", "k-launcher-image")
          : drawIcon(target.icon, 24),
        hub.chat.hasNews ? element("span", { class: "k-news" }) : undefined,
      ];
    };
    const button = element(
      "button",
      {
        "aria-label": target.label,
        class: `kl-hub-launcher${current ? ` k-wide k-shows-${current.kind}` : ""}`,
        type: "button",
      },
      ...content()
    );
    style(button);
    if (current?.kind === "favorites") {
      const others = hub.favorites.products.filter(
        ({ id }) => id !== current.product.id
      );
      button.style.setProperty(
        "--k-wide",
        `${favoritesWidth(others.length)}px`
      );
    }
    button.addEventListener("click", () => {
      if (current) {
        open(current);
      } else {
        this.dismissWelcome(target);
        this.visit(target.path, target.event);
      }
    });
    return [button];
  }

  /** A floating drawer shrinks into the button, which answers with a small jump. */
  bounce() {
    later(this.parts.hub.signal, slideTime, () => {
      this.node.classList.add("k-bounce");
      later(this.parts.hub.signal, bounceTime, () =>
        this.node.classList.remove("k-bounce")
      );
    });
  }
}
