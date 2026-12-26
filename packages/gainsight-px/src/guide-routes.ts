import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import type { Engagement } from "./engagement.js";
import { canVisit } from "./navigation.js";
import type { Settings } from "./settings.js";
import { queryOf } from "./text.js";
import { resolveAddress } from "./url-placeholders.js";

const guideName = "aptGuideId";
const activationName = "aptActivationType";
const parametersKey = "px.guide.queryParams";
const angularNames = [
  "angular",
  "getAngularTestability",
  "getAllAngularRootElements",
];

const partsOf = (address: string) => {
  const start = address.indexOf("#");
  return start === -1
    ? undefined
    : { hash: address.slice(start), page: address.slice(0, start) };
};
const changesOnlyHash = (from: string, to: string) => {
  const one = partsOf(from);
  const other = partsOf(to);
  return Boolean(
    one && other && one.page === other.page && one.hash !== other.hash
  );
};
const withParameters = (address: string, parameters: Fields) => {
  const { hash, origin, pathname, search } = new URL(
    address,
    window.location.href
  );
  const query = [search.replace(/^\?/u, ""), queryOf(parameters)]
    .filter(Boolean)
    .join("&");
  return `${origin}${pathname}?${query}${hash}`;
};
const keepsParameters = (settings: Settings) =>
  settings.is("useSessionStorageForRedirect");

/** Remove the parameters of a guide from the address and the tab. */
export const clearGuideParameters = (settings: Settings) => {
  if (keepsParameters(settings)) {
    window.sessionStorage.removeItem(parametersKey);
  }
  const { hash, host, pathname, protocol, search } = window.location;
  const pairs = search
    .slice(1)
    .split("&")
    .filter((pair) => {
      const [name = ""] = pair.split("=");
      return pair !== "" && name !== guideName && name !== activationName;
    });
  const query = pairs.length > 0 ? `?${pairs.join("&")}` : "";
  const target = `${protocol}//${host}${pathname}${query}${hash}`;
  if (target !== window.location.href) {
    window.history.replaceState("", document.title, target);
  }
};
export interface GuideParameters {
  activation: string | undefined;
  guide: string | undefined;
}
/** The guide that another page wants this one to go on with. */
export const readGuideParameters = (
  settings: Settings,
  stored: Fields | undefined
): GuideParameters => {
  const query = new URLSearchParams(window.location.search);
  const known = keepsParameters(settings) ? stored : undefined;
  return {
    activation: query.get(activationName) ?? textOf(known?.[activationName]),
    guide: query.get(guideName) ?? textOf(known?.[guideName]),
  };
};
export const storedParameters = () =>
  window.sessionStorage.getItem(parametersKey) ?? undefined;

export interface RedirectOptions {
  isNewTab?: boolean;
  isReplacing?: boolean;
  /** Runs when the page itself stays. */
  onArrived?: () => void;
}
export const resolved = (pattern: Fields[string]) =>
  resolveAddress(window.location.href, textOf(pattern) ?? "");
/** Resolve an address. It is empty when it is this page or no page at all. */
export const elsewhere = (pattern: Fields[string]) => {
  const address = resolved(pattern);
  return address === window.location.href || !canVisit(address) ? "" : address;
};
/** Leads people to the pages that the steps of a guide belong to. */
export class GuideRoutes {
  readonly #settings: Settings;
  constructor(settings: Settings) {
    this.#settings = settings;
  }
  /** Angular apps that keep the query in the hash get no new page. */
  get isInPage() {
    return (
      this.#settings.is("queryParamsInHash") &&
      angularNames.some((name) => name in window)
    );
  }
  staysOn(address: string) {
    return (
      this.#settings.is("supportAutoHashChangeDetection") &&
      changesOnlyHash(window.location.href, address)
    );
  }
  clear() {
    clearGuideParameters(this.#settings);
  }
  /** Add what the next page needs to go on with the guide. */
  continued(address: string, { fields, id }: Engagement) {
    if (this.isInPage || this.staysOn(address)) {
      return address;
    }
    const parameters = Object.fromEntries([
      [guideName, id],
      [activationName, fields.activationType],
    ]);
    if (keepsParameters(this.#settings)) {
      window.sessionStorage.setItem(parametersKey, JSON.stringify(parameters));
      return address;
    }
    return withParameters(address, parameters);
  }
  /** Go back to a page, which finds the guide by its ID. */
  returning(address: string, guide: string) {
    return this.staysOn(address)
      ? address
      : withParameters(address, { [guideName]: guide });
  }
  go(
    address: string,
    { isNewTab, isReplacing, onArrived }: RedirectOptions = {}
  ) {
    if (!canVisit(address)) {
      return;
    }
    const isStaying = this.staysOn(address);
    if (isReplacing && !isStaying) {
      window.history.replaceState({}, document.title, address);
      onArrived?.();
    } else if (isNewTab) {
      window.open(address, "_blank");
    } else {
      window.location.href = address;
      if (isStaying) {
        onArrived?.();
      }
    }
  }
}
