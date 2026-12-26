import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { trapFocus } from "@ownside/widget/focus";
import { createHost } from "@ownside/widget/host";

import { openArticle, openBaseArticle } from "./kc-article.js";
import type { CenterConfig } from "./kc-config.js";
import { heights, limited } from "./kc-config.js";
import type { CenterContent, Entry, Group } from "./kc-content.js";
import { unseenIn } from "./kc-content.js";
import { drawing } from "./kc-drawings.js";
import { homeScreen } from "./kc-home.js";
import { HubSearch } from "./kc-hub-search.js";
import { Launcher } from "./kc-launcher.js";
import type { CenterRequests, Finding } from "./kc-requests.js";
import { fitsVisit } from "./kc-rules.js";
import { CenterSearch } from "./kc-search.js";
import type { CenterActions, Screen, Stage } from "./kc-stage.js";
import { headerOf, onPress, wordsOf } from "./kc-stage.js";
import { centerStyles, themeOf } from "./kc-styles.js";
import type { Settings } from "./settings.js";
import { resolveAddress } from "./url-placeholders.js";

const wide = 640;
const gap = 16;
const edge = 10;
const readDelay = 3000;
const sizeKey = "px.kc.size";

export interface ViewOptions {
  actions: CenterActions;
  config: CenterConfig;
  container: HTMLElement;
  content: CenterContent;
  facts: () => Fields;
  requests: CenterRequests;
  settings: Settings;
  signal: AbortSignal;
}
const toolOf = (label: string, name: "close" | "expand") => {
  const button = element("button", {
    "aria-label": label,
    class: "tool",
    type: "button",
  });
  button.append(drawing(name));
  return button;
};

/** The first generation lists what all fitting recommendations contain. */
const merged = (groups: Group[]): Group | undefined => {
  const [first] = groups;
  const items = new Map(
    groups.flatMap((group) => group.items).map((item) => [item.id, item])
  );
  return first && { ...first, items: [...items.values()] };
};
/** Ask before a guide leads to another page. */
const askScreen = (stage: Stage, onYes: () => void): Screen => {
  const yes = element(
    "button",
    { class: "main", type: "button" },
    wordsOf(stage, "guideRedirectConfirmButton", "Take me there")
  );
  onPress(yes, onYes);
  const no = element(
    "button",
    { class: "link", type: "button" },
    wordsOf(stage, "guideRedirectCancelButton", "Cancel")
  );
  onPress(no, stage.back);
  const question = wordsOf(
    stage,
    "guideRedirectMessage",
    "Launching this Guide will redirect you to a different page"
  );
  return {
    kind: "question",
    node: element(
      "section",
      { class: "screen" },
      headerOf(stage, ""),
      element("div", { class: "scroll thanks" }, question, yes, no)
    ),
  };
};

/** Draws one knowledge center: its button, its panel and the screens in it. */
export class CenterView implements Stage {
  readonly actions: CenterActions;
  readonly config: CenterConfig;
  readonly requests: CenterRequests;
  readonly settings: Settings;
  readonly signal: AbortSignal;
  content: CenterContent;
  labels: Value;
  recommendation: Stage["recommendation"];
  taskList: Stage["taskList"];
  readonly #facts: () => Fields;
  readonly #launcher: Launcher | undefined;
  readonly #panel: HTMLElement;
  readonly #screens = element("div", { class: "screens" });
  readonly #search: CenterSearch | HubSearch;
  readonly #stack: Screen[] = [];
  /** Articles in the list that count as read, or soon will. */
  readonly #read = new Set<string>();
  #height: number;
  #isExpanded = false;
  constructor(options: ViewOptions) {
    const { actions, config, container, content, facts, requests } = options;
    this.actions = actions;
    this.config = config;
    this.content = content;
    this.labels = config.labels;
    this.requests = requests;
    this.settings = options.settings;
    this.signal = options.signal;
    this.#facts = facts;
    this.#height = config.height;
    const host = createHost({
      id: "gainsight-px-knowledge-center",
      parent: container,
      styles: centerStyles,
      zIndex: config.zIndex,
    });
    for (const [name, value] of themeOf(config)) {
      host.element.style.setProperty(`--kc-${name}`, value);
    }
    this.#choose();
    this.#panel = this.#createPanel();
    host.root.append(this.#panel);
    if (!config.anchor) {
      if (!config.isLauncherHidden) {
        this.#launcher = new Launcher(
          config,
          {
            onMove: () => this.#layOut(),
            onToggle: () => this.#toggle(),
          },
          this.signal
        );
        host.root.append(this.#launcher.node);
      }
      window.addEventListener("resize", () => this.#layOut(), {
        signal: this.signal,
      });
    }
    this.#search = config.search.useFederatedSearch
      ? new HubSearch(this)
      : new CenterSearch(this);
    this.#stack.push(homeScreen(this, this.#search));
    this.#screens.append(...this.#stack.map(({ node }) => node));
    this.#drawCount();
  }
  get facts() {
    return this.#facts();
  }
  get isOpen() {
    return !this.#panel.hidden;
  }
  get panel() {
    return this.#panel;
  }
  #createPanel() {
    const { anchor, greeting, isResizable } = this.config;
    const expand = toolOf("expand", "expand");
    onPress(expand, () => {
      this.#isExpanded = !this.#isExpanded;
      expand.ariaLabel = this.#isExpanded ? "collapse" : "expand";
      expand.replaceChildren(drawing(this.#isExpanded ? "collapse" : "expand"));
      this.#layOut();
    });
    const close = toolOf("close button", "close");
    onPress(close, () => this.#toggle());
    const panel = element(
      "div",
      {
        "aria-label": greeting || "Knowledge Center",
        class: "px-widget-window",
        hidden: true,
        role: "dialog",
        tabindex: "-1",
      },
      isResizable && !anchor ? this.#resizer() : null,
      element("div", { class: "bar" }, expand, close),
      this.#screens
    );
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        this.#toggle();
      }
    });
    if (!anchor) {
      trapFocus(panel);
    }
    return panel;
  }
  /** The upper edge of the panel, which changes its height. */
  #resizer() {
    const handle = element("div", { class: "resizer" });
    handle.addEventListener("pointerdown", ({ clientY, pointerId }) => {
      const start = this.#panel.getBoundingClientRect().height;
      const ending = new AbortController();
      const { signal } = ending;
      handle.setPointerCapture(pointerId);
      handle.addEventListener(
        "pointermove",
        (event) => {
          this.#height = limited(
            start + clientY - event.clientY,
            heights.least,
            heights.most
          );
          this.#layOut();
        },
        { signal }
      );
      const stop = () => {
        ending.abort();
        const { height, width } = this.#panel.getBoundingClientRect();
        window.localStorage.setItem(
          sizeKey,
          JSON.stringify({ height: `${height}px`, width: `${width}px` })
        );
      };
      handle.addEventListener("pointerup", stop, { signal });
      handle.addEventListener("pointercancel", stop, { signal });
    });
    return handle;
  }
  /** The size that the panel wants. */
  get size() {
    return {
      height: this.#height,
      width: this.#isExpanded ? wide : this.config.width,
    };
  }
  /** Put the panel where an element of the page asks for it. */
  place({ left, top }: { left: number; top: number }, isFixed: boolean) {
    const { style } = this.#panel;
    const { height, width } = this.size;
    style.position = isFixed ? "fixed" : "absolute";
    style.left = `${left}px`;
    style.top = `${top}px`;
    style.width = `${width}px`;
    style.height = `${height}px`;
  }
  /** Put the panel above its button, or below when there is no space. */
  #layOut() {
    if (!this.#launcher || !this.isOpen) {
      return;
    }
    const button = this.#launcher.node.getBoundingClientRect();
    const { innerHeight, innerWidth } = window;
    const width = Math.min(this.size.width, innerWidth - edge * 2);
    const above = button.top - gap - edge;
    const below = innerHeight - button.bottom - gap - edge;
    const isBelow = above < this.size.height && below > above;
    const height = Math.min(this.size.height, isBelow ? below : above);
    const { isLeft } = this.config.launcher;
    const left = limited(
      isLeft ? button.left : button.right - width,
      edge,
      Math.max(innerWidth - edge - width, edge)
    );
    const { style } = this.#panel;
    style.left = `${left}px`;
    style.top = `${isBelow ? button.bottom + gap : button.top - gap - height}px`;
    style.width = `${width}px`;
    style.height = `${height}px`;
  }
  #drawCount() {
    this.#launcher?.show(this.isOpen, unseenIn(this.content.entries));
  }
  #toggle() {
    if (this.isOpen) {
      this.close();
      this.#launcher?.button.focus({ preventScroll: true });
      this.actions.toggled(false, true, this.taskList?.id);
    } else {
      this.open();
    }
  }
  open(isTracked = true) {
    if (this.isOpen) {
      return;
    }
    this.#panel.hidden = false;
    this.#panel.classList.add("enter");
    this.#layOut();
    this.#drawCount();
    this.#stack.at(-1)?.onShow?.();
    if (isTracked) {
      this.#panel.focus({ preventScroll: true });
    }
    this.actions.toggled(true, isTracked, this.taskList?.id);
  }
  /** Close without telling anyone. */
  close() {
    this.#panel.hidden = true;
    this.#drawCount();
  }
  /** Pick the task list and the recommendation for this page and visitor. */
  #choose() {
    const { recommendations, taskLists } = this.content;
    const address = window.location.href;
    const facts = this.#facts();
    this.taskList = taskLists.find(
      ({ entries, ruleSets }) =>
        entries.some(({ isDone }) => !isDone) &&
        fitsVisit(ruleSets, address, facts)
    );
    const suggested = recommendations.filter(({ ruleSets }) =>
      fitsVisit(ruleSets, address, facts)
    );
    this.recommendation = this.config.isFirst
      ? merged(suggested)
      : suggested[0];
  }
  /** Draw what has changed in the content or on the page. */
  update(content = this.content) {
    const before = this.taskList?.id;
    this.content = content;
    this.#choose();
    const after = this.taskList?.id;
    if (this.isOpen && after && after !== before) {
      this.actions.toggled(true, true, after, "KC_STATE_TASKLIST_REFRESH");
    }
    for (const { update } of this.#stack) {
      update?.();
    }
    this.#drawCount();
  }
  readonly back = () => {
    if (this.#stack.length > 1) {
      this.#stack.pop()?.node.remove();
      const top = this.#stack.at(-1);
      if (top) {
        top.node.hidden = false;
        top.onShow?.();
      }
      this.#panel.focus({ preventScroll: true });
    }
  };
  home() {
    this.#search.forget();
    while (this.#stack.length > 1) {
      this.back();
    }
  }
  push(screen: Screen) {
    const top = this.#stack.at(-1);
    if (top?.kind === screen.kind) {
      return;
    }
    if (top) {
      top.node.hidden = true;
    }
    this.#stack.push(screen);
    this.#screens.append(screen.node);
    screen.onShow?.();
    this.#panel.focus({ preventScroll: true });
  }
  readonly watchCard = (entry: Entry, node: Element) => {
    const read = () => {
      const { bottom, height, top } = node.getBoundingClientRect();
      const view = this.#panel.getBoundingClientRect();
      const isSeen =
        height > 0 && top <= view.bottom && bottom > view.top && this.isOpen;
      if (isSeen && !this.#read.has(entry.id)) {
        this.#read.add(entry.id);
        this.actions.viewArticle(entry, {});
      }
    };
    const watch = new IntersectionObserver(([change]) => {
      if (change?.isIntersecting && !this.#read.has(entry.id)) {
        later(this.signal, readDelay, read);
      }
    });
    watch.observe(node);
    this.signal.addEventListener("abort", () => watch.disconnect(), {
      once: true,
    });
  };
  openEntry(entry: Entry, finding: Finding = {}) {
    const { href } = window.location;
    if (
      this.config.isFirst &&
      entry.type === "GUIDE" &&
      resolveAddress(href, entry.target) !== href
    ) {
      this.push(
        askScreen(this, () => {
          this.back();
          this.actions.openEngagement(entry, finding);
        })
      );
      return;
    }
    this.#openEntry(entry, finding);
  }
  #openEntry(entry: Entry, finding: Finding) {
    const { actions } = this;
    switch (entry.type) {
      case "ARTICLE": {
        openArticle(entry, finding, this);
        break;
      }
      case "KNOWLEDGE_BASE_ARTICLE": {
        openBaseArticle(entry, finding, this, this.#panel);
        break;
      }
      case "CUSTOM_LINK":
      case "LINK": {
        actions.openLink(entry, finding);
        break;
      }
      case "FUNC_CALL": {
        actions.callFunction(entry);
        break;
      }
      default: {
        actions.openEngagement(entry, finding);
      }
    }
  }
}
