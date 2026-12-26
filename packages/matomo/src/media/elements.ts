import { memberOf } from "@ownside/core/forms";

import { absoluteUrl } from "../url.js";

/** Read the first attribute that has a value. */
const firstOf = (element: Element, names: readonly string[]) => {
  for (const name of names) {
    const value = element.getAttribute(name);
    if (value) {
      return value;
    }
  }
  return null;
};

export const isMediaIgnored = (element: Element) =>
  element.matches("[data-matomo-ignore],[data-piwik-ignore]");

export const namedResource = (element: Element) =>
  firstOf(element, ["data-matomo-resource", "data-piwik-resource"]);

export const getMediaResource = <Fallback>(
  element: Element,
  fallback: Fallback
) => namedResource(element) ?? (element.getAttribute("src") || fallback);

export const hasNamedTitle = (element: Element) =>
  firstOf(element, ["data-matomo-title", "data-piwik-title"]) !== null;

export const getMediaTitle = (element: Element) =>
  firstOf(element, ["data-matomo-title", "data-piwik-title", "title", "alt"]);

export const hasCssClass = (element: Element | null, name: string) =>
  element?.classList.contains(name) ?? false;

/** Find a class on one of the closest parents. */
export const getFirstParentWithClass = (
  element: Element,
  name: string,
  levels = Infinity
): Element | null => {
  let parent = memberOf(element, "parentElement");
  for (let level = 0; parent && level < levels; level += 1) {
    if (hasCssClass(parent, name)) {
      return parent;
    }
    parent = memberOf(parent, "parentElement");
  }
  return null;
};

export const isFullscreen = (element: Element) =>
  document.fullscreenElement === element;

/** Helpers that Matomo offers to pages that add their own players. */
export const elementHelpers = {
  getAttribute: (element: Element, name: string) => element.getAttribute(name),
  getFirstParentWithClass,
  getMediaResource,
  getMediaTitle,
  hasCssClass,
  isFullscreen,
  isMediaIgnored,
  setAttribute: (element: Element, name: string, value: string) =>
    element.setAttribute(name, value),
};
export const urlHelpers = {
  getLocation: () => window.location,
  makeUrlAbsolute: (url: string) => absoluteUrl(url),
};
