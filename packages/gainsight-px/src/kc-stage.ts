import type { Fields, Value } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeLink } from "@ownside/widget/urls";

import { contentOf } from "./content-markup.js";
import type { CenterConfig } from "./kc-config.js";
import type { CenterContent, Entry, Group, TaskList } from "./kc-content.js";
import { drawing } from "./kc-drawings.js";
import type { CenterRequests, Finding } from "./kc-requests.js";
import type { Settings } from "./settings.js";

/** What people do in the knowledge center that the rest of PX takes care of. */
export interface CenterActions {
  callFunction: (entry: Entry) => void;
  feedback: (details: Fields) => void;
  /** Open an article by its number, from the content or from PX. */
  openArticle: (id: string) => void;
  openEngagement: (entry: Entry, finding: Finding) => void;
  openLink: (entry: Entry, finding: Finding) => void;
  refresh: () => void;
  searched: (text: string) => void;
  toggled: (
    isOpen: boolean,
    isTracked: boolean,
    taskList?: string,
    state?: string
  ) => void;
  viewArticle: (entry: Entry, finding: Finding) => void;
  viewResult: (result: Fields, finding: Finding) => void;
}
/** One page of the panel. */
export interface Screen {
  /** Two screens of one kind do not open on top of each other. */
  readonly kind: string;
  readonly node: HTMLElement;
  /** Runs each time the screen comes to the front. */
  readonly onShow?: () => void;
  /** Runs when the content or the page has changed. */
  readonly update?: () => void;
}
/** What the screens work with. */
export interface Stage {
  readonly actions: CenterActions;
  readonly config: CenterConfig;
  readonly content: CenterContent;
  readonly facts: Fields;
  /** Labels that limit which articles a search finds. */
  readonly labels: Value;
  readonly recommendation: Group | undefined;
  readonly requests: CenterRequests;
  readonly settings: Settings;
  readonly signal: AbortSignal;
  readonly taskList: TaskList | undefined;
  back: () => void;
  home: () => void;
  /** Count an article of the list as read once it stays in view. */
  watchCard: (entry: Entry, node: Element) => void;
  openEntry: (entry: Entry, finding?: Finding) => void;
  push: (screen: Screen) => void;
}

export const titleOf = (title: string, count = 0) =>
  element(
    "div",
    { class: "title" },
    element("h2", {}, title),
    count > 0 ? element("span", { class: "count" }, String(count)) : null
  );
export const subtitleOf = (text: string) =>
  text ? element("p", { class: "subtitle" }, text) : null;

/** A text of the panel that the account can change. */
export const wordsOf = ({ config }: Stage, name: string, usual: string) =>
  textOf(config.texts[name]) || usual;
export const onPress = (node: HTMLElement, action: () => void) =>
  node.addEventListener("click", action);
export const outlink = (address: string, ...children: (Node | string)[]) =>
  element(
    "a",
    { href: safeLink(address), rel: "noopener", target: "_blank" },
    ...children
  );
/** The top of a screen, with the way back and a link to the original. */
export const headerOf = (
  stage: Stage,
  title: Node | string,
  { address = "", onBack = stage.back } = {}
) => {
  const back = element("button", { class: "tool", type: "button" });
  back.append(drawing("back", "Go back arrow"));
  onPress(back, onBack);
  const link = address
    ? outlink(address, drawing("link", "Open in a new tab"))
    : null;
  link?.classList.add("tool");
  return element(
    "header",
    { class: "top" },
    back,
    element("div", { class: "name" }, title),
    link
  );
};

/** Show HTML of the account in a tree of its own, so that styles stay apart. */
export const accountBody = (
  html: string,
  settings: Settings,
  isRemote = false
) => {
  const node = element("div", { class: "account" });
  const inside = element("div", { "data-remote": isRemote });
  const markup = contentOf(html, settings);
  for (const link of markup.querySelectorAll("a[href]:not([target])")) {
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener");
  }
  inside.append(markup);
  node.attachShadow({ mode: "open" }).append(inside);
  return node;
};
/** Read the text of HTML without showing it. */
export const textIn = (html: string, settings: Settings) =>
  (contentOf(html, settings).textContent ?? "").trim();
/** Open an address as a link would, in a new tab. */
export const openTab = (address: string, near: Element) => {
  const link = outlink(address);
  near.append(link);
  link.click();
  link.remove();
};
const day = 86_400_000;
const steps = [
  { limit: 44_500, text: () => "a few seconds ago" },
  { limit: 89_500, text: () => "a minute ago" },
  {
    limit: 44.5 * 60_000,
    text: (age: number) => `${Math.round(age / 60_000)} minutes ago`,
  },
  { limit: 89.5 * 60_000, text: () => "an hour ago" },
  {
    limit: 21.5 * 3_600_000,
    text: (age: number) => `${Math.round(age / 3_600_000)} hours ago`,
  },
  { limit: 35.5 * 3_600_000, text: () => "a day ago" },
  {
    limit: 25.5 * day,
    text: (age: number) => `${Math.round(age / day)} days ago`,
  },
  { limit: 45.5 * day, text: () => "a month ago" },
  {
    limit: 320 * day,
    text: (age: number) => `${Math.round(age / day / 30.4)} months ago`,
  },
  { limit: 547 * day, text: () => "a year ago" },
];
/** Say how long ago something was, in words. */
export const agoOf = (date: string) => {
  const age = Math.max(Date.now() - new Date(date).getTime(), 0);
  if (Number.isNaN(age)) {
    return "";
  }
  const step = steps.find(({ limit }) => age < limit);
  return step?.text(age) ?? `${Math.round(age / day / 365.25)} years ago`;
};
