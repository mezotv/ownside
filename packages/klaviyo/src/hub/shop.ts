import { exposeGlobal } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import type { HubSettings } from "./settings.js";

type Host = Window & { customerHub?: Fields };
const host = (): Host => window;

/** What the store tells the hub about its customer and pages. */
export const shopContext = () => fieldsOf(host().customerHub);
export const hasShopContext = () => Boolean(host().customerHub);
/** The customer whom the store itself knows. */
export const shopCustomer = () => idOf(shopContext().userId) || undefined;

/** Keep an address as the store wrote it, but only one that leads to a page. */
const routeOf = (value: Value) => {
  const route = textOf(value) ?? "";
  return URL.canParse(route, location.href) &&
    /^https?:$/u.test(new URL(route, location.href).protocol)
    ? route || undefined
    : undefined;
};

export const shopRoutes = () => {
  const routes = fieldsOf(shopContext().storefrontRoutes);
  return {
    addresses: routeOf(routes.addresses),
    login: routeOf(routes.login),
    logout: routeOf(routes.logout),
    profile: routeOf(routes.profile),
  };
};

export const shopLanguages = () =>
  listOf(fieldsOf(shopContext().storeLocale).availableLanguages)
    .map((item) => textOf(fieldsOf(item).isoCode ?? fieldsOf(item).iso_code))
    .filter((code) => code !== undefined);

/** Learn something about the customer that the page did not tell. */
export const updateShopContext = (fields: Fields) => {
  host().customerHub = Object.assign(host().customerHub ?? {}, fields);
};

/** A store without Shopify's own pages gives its addresses in the settings. */
export const fillHeadlessContext = (settings: HubSettings) => {
  const own = settings.section("headlessShopifySettings");
  return exposeGlobal(host(), "customerHub", {
    activeProduct: undefined,
    storeDomain: settings.storeDomain,
    storefrontRoutes: {
      addresses: textOf(own.addressesRoute) ?? "",
      login: textOf(own.loginRoute) ?? "",
      logout: textOf(own.logoutRoute) ?? "",
      profile: textOf(own.profileRoute) ?? "",
      register: "",
    },
    userId: null,
  });
};

/** The address of a page without its host. Two slashes at the start would name another one. */
export const pathOf = ({ hash, pathname, search }: Location | URL) =>
  `${pathname.replace(/^\/+/u, "/")}${search}${hash}`;

/** The login page of the store, which leads back to the hub. */
export const loginLink = (path: string, locale: string, country?: string) => {
  const { login } = shopRoutes();
  if (!login) {
    return "";
  }
  const target = new URL(location.href);
  target.hash = `#k-hub${path}`;
  const back = pathOf(target);
  if (
    login.startsWith("https://shopify.com") ||
    login.includes("customer_authentication")
  ) {
    const query = new URLSearchParams({
      locale: locale.split("-")[0] ?? "en",
      return_to: back,
      ...(country && { region_country: country }),
    });
    return `/customer_authentication/login?${query}`;
  }
  if (!login.startsWith("/")) {
    return login;
  }
  const { pathname } = new URL(login, location.origin);
  return `${pathname}?${new URLSearchParams({ return_url: back })}`;
};

/** Wait for an answer, but not longer than the given time. */
export const within = async <Result>(limit: number, work: Promise<Result>) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const timer = setTimeout(() => resolve(null), limit);
  try {
    return (await Promise.race([work, promise])) ?? undefined;
  } finally {
    clearTimeout(timer);
  }
};
