import { attributeOf, closestTo, isMatch } from "../elements.js";
import type { HubSettings } from "./settings.js";
import { shopRoutes } from "./shop.js";

const accountLinks = [
  'a[href$="/account/login"]',
  'a[href$="/account"]',
  'a[href^="https://shopify.com/"][href*="/account"]',
  'a[href*="customer_identity/redirect"]',
  'a[href*="customer_authentication/redirect"]',
];
const anyLink = "a[href]";
const cartTarget = "#k-hub/cart";

const keeps = (link: Element) => {
  const mark = closestTo(link, "[data-k-hub-ignore]");
  return mark !== null && attributeOf(mark, "data-k-hub-ignore") !== "false";
};

/** The part of the store's own account button that somebody clicked. */
const findOwn = (event: MouseEvent) => {
  const path = event
    .composedPath()
    .filter((node) => node instanceof HTMLElement);
  const place = path.findIndex(
    ({ localName }) => localName === "shopify-account"
  );
  if (place !== -1) {
    const isInside = path
      .slice(0, place)
      .some((node) => node instanceof HTMLDialogElement);
    return isInside ? undefined : path[place];
  }
  return path.find((node) => isMatch(node, "button.account-button"));
};

/** Open the hub from the links that led to the account pages of the store. */
export const watchLinks = (
  signal: AbortSignal,
  {
    isChatOnly,
    isVisible,
    open,
    settings,
    signOut,
  }: {
    isChatOnly: () => boolean;
    isVisible: () => boolean;
    open: () => void;
    settings: HubSettings;
    signOut: () => void;
  }
) => {
  const isActive = () => isVisible() && settings.isOnboarded && !isChatOnly();
  const changed = new Map<Element, string>();
  const { login, logout, profile } = shopRoutes();
  const selector = [
    ...accountLinks,
    ...(profile ? [`a[href$="${CSS.escape(profile)}"]`] : []),
  ].join(",");
  const cart = settings.section("cart");
  const change = (link: HTMLAnchorElement, target: string) => {
    if (!keeps(link) && !changed.has(link)) {
      changed.set(link, link.getAttribute("href") ?? "");
      link.setAttribute("href", target);
    }
  };
  const restore = () => {
    for (const [link, target] of changed) {
      link.setAttribute("href", target);
    }
    changed.clear();
  };
  const isOwn = location.pathname.endsWith("/account/register");
  const update = () => {
    if (!isActive()) {
      restore();
      return;
    }
    if (isOwn) {
      return;
    }
    if (settings.replacesLinks) {
      for (const link of document.querySelectorAll<HTMLAnchorElement>(
        selector
      )) {
        const target = link.getAttribute("href") ?? "";
        change(
          link,
          target.includes("account/orders") ? "#k-hub/orders" : "#k-hub"
        );
      }
    }
    if (settings.hasCart && cart.replaceCartLinks) {
      for (const link of document.querySelectorAll<HTMLAnchorElement>(
        'a[href$="/cart"]'
      )) {
        change(link, cartTarget);
      }
    }
  };
  document.addEventListener(
    "click",
    (event) => {
      const link =
        event.target instanceof Element
          ? closestTo(event.target, anyLink)
          : null;
      const target = link?.getAttribute("href") ?? "";
      if (
        link &&
        (logout ? target === logout : /\/account\/logout/u.test(target))
      ) {
        signOut();
        return;
      }
      if (!link || !target.includes("#k-hub") || !isActive()) {
        return;
      }
      if (changed.has(link)) {
        event.preventDefault();
        event.stopPropagation();
        location.hash = target;
      }
      if (target === cartTarget && changed.has(link)) {
        return;
      }
      // An open menu of the store closes with this key.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      open();
    },
    { signal }
  );
  if (settings.isShopify && settings.replacesLinks) {
    window.addEventListener(
      "click",
      (event) => {
        const own = findOwn(event);
        if (own && !keeps(own) && isActive()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          location.hash = "#k-hub";
          open();
        }
      },
      { capture: true, signal }
    );
  }
  signal.addEventListener("abort", restore, { once: true });
  update();
  return { login, update };
};
