import { element } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { paths } from "./app.js";
import { offersOrders } from "./home-view.js";
import { promisesReply } from "./replies.js";
import { keys } from "./storage.js";

const minute = 60_000;
const day = 24 * 60 * minute;
const closingSoon = 15;
const waits = { long: 15 * 60, short: 60 };

/** Texts for the promises that name no waiting time. */
const promises = new Map([
  ["reply-in-day", "usualReplyTimeDay"],
  ["reply-in-hours", "usualReplyTimeHours"],
  ["reply-in-minutes", "usualReplyTimeMinutes"],
  ["reply-shortly", "usualReplyTimeMinutes"],
] as const);
const isPromise = (
  reply: string
): reply is Parameters<typeof promises.get>[0] =>
  [...promises.keys()].some((name) => name === reply);

const waitText = (seconds: number) => {
  if (seconds <= waits.short) {
    return "waitTimeShortHeader";
  }
  return seconds >= waits.long ? "waitTimeLongHeader" : "waitTimeMediumHeader";
};
const backText = ({ availability, texts }: App) => {
  const opening = availability.hours.nextOpening();
  if (opening === undefined) {
    return "";
  }
  const { language } = texts;
  const format = (options: Intl.DateTimeFormatOptions, locale: string) =>
    new Intl.DateTimeFormat(locale, options).format(opening);
  return opening - Date.now() < day
    ? texts.app("backLabelBackAt", {
        time: format({ hour: "numeric", minute: "2-digit" }, "en-US"),
      })
    : texts.app("backLabelBackOn", {
        weekday: format({ weekday: "long" }, language.replace("cz", "cs")),
      });
};

/** When a visitor who leaves a message can expect an answer. */
export const describeStatus = (app: App) => {
  const { account, availability, path, storage, texts } = app;
  if (path !== paths.offline) {
    return "";
  }
  const { enabled, reply } = account.preferences.autoResponder;
  const isOpen = availability.hours.isOpen();
  if (enabled && availability.online) {
    const seconds = Number(storage.get(keys.waitTime) ?? 0);
    if (isPromise(reply)) {
      return texts.app(promises.get(reply) ?? "usualReplyTimeHours");
    }
    if (seconds > 0) {
      return texts.app(waitText(seconds));
    }
  }
  return enabled || !isOpen ? backText(app) : "";
};

/** A warning while the visitor writes to a shop that is closed or about to close. */
export const describeClosing = (app: App) => {
  const { account, availability, features, texts } = app;
  if (app.path !== paths.chat || features.assistant() || promisesReply(app)) {
    return "";
  }
  const shop = { shopName: account.name };
  if (!availability.hours.isOpen()) {
    return texts.app("shopClosed", shop);
  }
  const closing = availability.hours.nextClosing();
  const minutes =
    closing === undefined
      ? Infinity
      : Math.floor((closing - Date.now()) / minute);
  if (minutes > closingSoon) {
    return "";
  }
  if (minutes > 1) {
    return texts.app("shopClosingSoon", { ...shop, minutes });
  }
  return texts.app(
    minutes === 1 ? "shopClosingInAMinute" : "shopClosingInLessThanAMinute",
    shop
  );
};

const glyphs = {
  account:
    "M12 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  cart: "M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM1 2v2h2l3.600 7.600L5.200 14c-.7 1.300.2 3 1.800 3h12v-2H7.400l1.100-2h7.500c.7 0 1.400-.4 1.700-1L21.300 5H5.200l-.9-2z",
  orders:
    "M4 3h16v18l-3-2-2.500 2-2.500-2-2.500 2L7 19l-3 2zm4 5v2h8V8zm0 4v2h8v-2z",
};
const glyph = (name: keyof typeof glyphs) => {
  const space = "http://www.w3.org/2000/svg";
  const image = document.createElementNS(space, "svg");
  image.setAttribute("viewBox", "0 0 24 24");
  image.setAttribute("aria-hidden", "true");
  const outline = document.createElementNS(space, "path");
  outline.setAttribute("d", glyphs[name]);
  outline.setAttribute("fill", "currentColor");
  image.append(outline);
  return image;
};
const tool = (name: keyof typeof glyphs, onPress: () => void) => {
  const node = element("button", { class: "icon", type: "button" });
  node.append(glyph(name));
  node.hidden = true;
  node.addEventListener("click", onPress);
  return node;
};
interface Tools {
  onCart: () => void;
  onOrders: () => void;
  onSignOut: () => void;
}
/** Shortcuts to the cart, to the orders and to the end of the session. */
export const createHeader = (
  current: () => App,
  { onCart, onOrders, onSignOut }: Tools
) => {
  const cart = tool("cart", onCart);
  const orders = tool("orders", onOrders);
  const account = tool("account", onSignOut);
  const caption = element("span");
  orders.classList.add("orders");
  orders.append(caption);
  let added = false;
  return {
    draw(offersCart: boolean, count: number) {
      const { chat, isSheet, path, portal, settings, texts } = current();
      if (!added) {
        added = true;
        chat.addHeaderTool(orders);
        chat.addHeaderTool(cart);
        chat.addHeaderTool(account);
      }
      const { signedIn } = portal;
      orders.hidden = !offersOrders(current());
      orders.classList.toggle("named", !signedIn && !isSheet);
      account.hidden =
        orders.hidden || !signedIn || isSheet || path === paths.flow;
      account.setAttribute("aria-label", texts.portal("signOut"));
      caption.textContent = texts.portal("trackOrders");
      orders.setAttribute(
        "aria-label",
        isSheet ? "Open account" : texts.portal("trackOrders")
      );
      cart.hidden = !offersCart || !settings.cartButton;
      cart.setAttribute(
        "aria-label",
        count > 0 ? `Cart, ${count} ${count === 1 ? "item" : "items"}` : "Cart"
      );
    },
  };
};
