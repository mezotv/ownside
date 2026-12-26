import type { PageContext } from "./context.js";
import type { TextName } from "./english.js";
import type { HubSettings } from "./settings.js";

type Draw = (context: PageContext) => HTMLElement;
export interface Route {
  /** Where the back button leads when there is no page before this one. */
  backTo?: string;
  draw: Draw;
  hidesBack?: boolean;
  /** Only for customers who are logged in. */
  isPrivate?: boolean;
  /** A control beside the button that closes the hub. */
  menu?: (context: PageContext) => HTMLElement;
  /** Stays as it is when somebody logs in or out. */
  isSteady?: boolean;
  /** The pages that this one slides over. */
  parents?: string[];
  /** Such as "/orders/:order". */
  pattern: string;
  /** Shows the tabs below the page. */
  tabs?: boolean;
  title?: TextName | undefined;
}
const matches = (pattern: string, path: string) => {
  const names = pattern.split("/");
  const values = (path === "/" ? path : path.replace(/\/$/u, "")).split("/");
  if (names.length !== values.length) {
    return;
  }
  const parts: string[] = [];
  for (const [index, name] of names.entries()) {
    const value = values[index] ?? "";
    if (name.startsWith(":") && value) {
      try {
        parts.push(decodeURIComponent(value));
      } catch {
        parts.push(value);
      }
    } else if (name !== value) {
      return;
    }
  }
  return parts;
};

export const findRoute = (routes: readonly Route[], path: string) => {
  for (const route of routes) {
    const parts = matches(route.pattern, path);
    if (parts) {
      return { parts, route };
    }
  }
};

/** "/orders/12" becomes "orders-id", as merchants use it in their styles. */
export const routeClass = (path: string) => {
  const name =
    path === "/"
      ? "home"
      : path.slice(1).replace(/\d.*/u, "id").replace("/", "-");
  return `kl-hub-route-${name}`;
};

/** The path in the address of the page, when it names the hub. */
export const readHash = () => {
  const found = /^#kl?-hub(?<path>\/.*)?$/u.exec(location.hash);
  if (!found) {
    return;
  }
  const path = (found.groups?.path ?? "/").replace(/\?.*$/u, "");
  return path.length > 1 ? path.replace(/\/$/u, "") : "/";
};

export type RouteList = (settings: HubSettings) => Route[];
