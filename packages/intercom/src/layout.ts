import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Data } from "./data.js";
import { findElement } from "./page.js";
import type { Session } from "./session.js";

/** Forms that the messenger can take on the page. */
const names = [
  "embedded",
  "full_page",
  "side_panel",
  "spotlight",
  "widget",
] as const;
export type LayoutName = (typeof names)[number];

const layoutOf = (name: string | undefined) =>
  names.find((item) => item === name);
const isInline = (name: LayoutName | undefined) =>
  name === "embedded" || name === "full_page";

/** Name of a layout in Intercom's reports. */
const tagOf = (name: LayoutName) => {
  if (isInline(name)) {
    return "full_page";
  }
  return name === "widget" ? "classic" : name;
};

/** Which form the messenger has, from the page and the workspace. */
export const createLayout = (
  data: Data,
  { state }: { state: Pick<Session["state"], "interaction" | "settings"> }
) => {
  let tag: string | undefined;
  /** The page started the full-page messenger with a command. */
  let commanded = false;
  const setting = (name: string) => textOf(state.settings[name])?.trim();
  const configured = () =>
    layoutOf(setting("messenger_layout")) ??
    layoutOf(textOf(data.launcher.messenger_layout)) ??
    "widget";
  /** The page itself asks for a layout that needs no element. */
  const detached = () => {
    const own = layoutOf(setting("messenger_layout"));
    return own !== undefined && !isInline(own) && !commanded;
  };
  const selector = () =>
    detached()
      ? undefined
      : setting("container_selector") ||
        setting("embed_messenger") ||
        undefined;
  const name = (): LayoutName => {
    const wanted = configured();
    if (selector()) {
      if (isInline(wanted)) {
        return wanted;
      }
      return commanded ? "full_page" : "embedded";
    }
    return isInline(wanted) ? "widget" : wanted;
  };

  return {
    /** What the workspace or the page asked for, for reports. */
    get configured() {
      return commanded ? "full_page" : configured();
    },
    /** Page element that holds the messenger. */
    container: () => findElement(selector() ?? ""),
    /** Only conversations, without the tabs of the workspace. */
    get conversationOnly() {
      return isInline(name()) || name() === "side_panel";
    },
    /** The reports use a new layout once it is on the page. */
    drawn() {
      const next = name();
      tag = tagOf(next);
      state.interaction =
        next === "widget" || isInline(next) ? "unknown" : undefined;
    },
    /** Page element for a message field that leads to the messenger. */
    entry: () =>
      isInline(name()) || name() === "spotlight"
        ? null
        : findElement(setting("entry_selector") ?? ""),
    /** The messenger fills an element of the page. */
    get inline() {
      return isInline(name());
    },
    /** It changes when the messenger has to be drawn again. */
    get key() {
      const next = name();
      return isInline(next)
        ? `${next} ${selector()} ${findElement(selector() ?? "") !== null}`
        : next;
    },
    get name() {
      return name();
    },
    get selector() {
      return selector();
    },
    /** Show the messenger in a page element, or stop doing that. */
    start(container?: string) {
      commanded = container !== undefined;
      const rest: Fields = Object.fromEntries(
        Object.entries(state.settings).filter(
          ([key]) => key !== "container_selector" && key !== "embed_messenger"
        )
      );
      if (container) {
        rest.container_selector = container;
      } else if (isInline(configured())) {
        rest.messenger_layout = "widget";
      }
      state.settings = rest;
    },
    get tag() {
      return tag;
    },
  };
};

export type Layout = ReturnType<typeof createLayout>;
