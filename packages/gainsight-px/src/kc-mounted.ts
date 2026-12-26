import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import type { Checksums } from "./checksum.js";
import type { DemandOrigin } from "./guide-resume.js";
import { keepDemand } from "./guide-resume.js";
import type { GuideStore } from "./guide-store.js";
import type { Listener } from "./hub.js";
import { containerId, placeContainer, pointBeside } from "./kc-anchor.js";
import type { CenterConfig } from "./kc-config.js";
import type { Entry } from "./kc-content.js";
import { centerContentOf, entryOf } from "./kc-content.js";
import type { CenterHost, ContentLogin, Finding } from "./kc-requests.js";
import { CenterRequests } from "./kc-requests.js";
import type { CenterActions } from "./kc-stage.js";
import { CenterView } from "./kc-view.js";
import { canVisit } from "./navigation.js";
import { standInOf } from "./stand-in.js";
import { resolveAddress } from "./url-placeholders.js";

/** The engagements that a knowledge center can open. */
export interface EngagementOpener {
  arrive: () => () => void;
  readonly checksums: Checksums | undefined;
  open: (id: string, origin: DemandOrigin) => void;
}
export interface CenterParts {
  engagements: EngagementOpener;
  host: CenterHost;
  login: ContentLogin;
  sendFeedback: (details: Fields) => void;
  store: GuideStore;
}
export interface MountOptions {
  config: CenterConfig;
  /** What the center lists. Without it, the center is empty until `load`. */
  content?: Fields | undefined;
  element?: Element | undefined;
  isByCommand: boolean;
  /** Turn an answer into content, or into nothing when it is not trusted. */
  read: (answer: Fields) => Fields | undefined;
}

type PageValue = Fields | Listener | Window;
const hasName = <Name extends string>(
  owner: PageValue,
  name: Name
): owner is PageValue & Record<Name, Fields | Listener> => name in owner;
/** Call a function of the page by a path such as `chat.open`. */
const callByName = (path: string, payload: Value) => {
  const names = path.split(".");
  const last = names.pop() ?? "";
  let owner: PageValue = window;
  for (const name of names) {
    if (!hasName(owner, name) || !(owner[name] instanceof Object)) {
      return;
    }
    owner = owner[name];
  }
  if (hasName(owner, last) && isCallable(owner[last])) {
    owner[last](payload);
  }
};
const stopped = ["click", "keydown", "keypress", "keyup"] as const;

/** One knowledge center on the page, and what its parts ask of PX. */
export class MountedCenter implements CenterActions {
  readonly config: CenterConfig;
  readonly #container = document.createElement("div");
  readonly #ending = new AbortController();
  readonly #parts: CenterParts;
  readonly #read: MountOptions["read"];
  readonly #requests: CenterRequests;
  readonly #view: CenterView;
  #content: Fields;
  #element: Element | undefined;
  /** What PX last heard about the panel. Unknown after an article of a search. */
  #isOpen: boolean | undefined = false;
  #isFilled: boolean;
  constructor(parts: CenterParts, options: MountOptions) {
    const { host, login, store } = parts;
    const { config, content, element, isByCommand, read } = options;
    this.config = config;
    this.#parts = parts;
    this.#read = read;
    this.#content = (content && read(content)) ?? {};
    this.#isFilled = content !== undefined;
    this.#element = element;
    const signal = AbortSignal.any([host.signal, this.#ending.signal]);
    store.set("apt.isDefaultKc", String(!isByCommand));
    store.set("apt.kcId", config.id);
    this.#container.id = containerId;
    this.#container.className = "apt-widget-top-container";
    for (const name of stopped) {
      this.#container.addEventListener(name, (event) =>
        event.stopPropagation()
      );
    }
    if (config.anchor && element) {
      placeContainer(
        this.#container,
        element,
        config.anchor,
        host.settings.root
      );
    } else {
      host.settings.root.append(this.#container);
    }
    signal.addEventListener("abort", () => this.#container.remove(), {
      once: true,
    });
    this.#requests = new CenterRequests(host, config.id, config.isFirst, login);
    this.#view = new CenterView({
      actions: this,
      config,
      container: this.#container,
      content: centerContentOf(this.#content),
      facts: () => host.globalContext.value,
      requests: this.#requests,
      settings: host.settings,
      signal,
    });
    for (const name of ["globalContextChanged", "pageview"]) {
      const stop = host.hub.on(name, () => this.#view.update());
      signal.addEventListener("abort", stop, { once: true });
    }
    const stopWatching = host.hub.on("pageview", () => this.fitPage());
    signal.addEventListener("abort", stopWatching, { once: true });
    if (!element || !standInOf(element)) {
      host.hub.emit("kcTriggered", { kcId: config.id });
    }
    if (config.isOpen) {
      this.#view.open(false);
    }
    this.fitPage();
  }
  /** Show the center only on the pages that the account has chosen. */
  fitPage() {
    const { excluded, included } = this.config;
    const { settings } = this.#parts.host;
    const address = window.location.href;
    const isWanted =
      !(excluded.length > 0 && settings.matches(excluded, address)) &&
      (included.length === 0 || settings.matches(included, address));
    this.#container.style.display = isWanted ? "" : "none";
    if (!isWanted) {
      this.close(false);
    }
  }
  setLabels(labels: Value) {
    this.#view.labels = labels;
  }
  /** Take the content of an answer in place of the current one. */
  receive(answer: Fields) {
    const content = this.#read(answer);
    if (!content) {
      return;
    }
    this.#content = content;
    this.#isFilled = true;
    this.#view.update(centerContentOf(content));
  }
  load(onDone?: () => void, onFailure?: () => void) {
    this.#requests.content({
      onAnswer: (answer) => {
        const content = fieldsOf(answer);
        this.receive(
          this.#isFilled && !this.config.isFirst
            ? { ...this.#content, entries: content.entries }
            : content
        );
        onDone?.();
      },
      ...(onFailure && { onFailure }),
    });
  }
  readonly refresh = () => this.load();
  get isOpen() {
    return this.#isOpen === true;
  }
  get isHidden() {
    return this.#container.classList.contains("apt-hidden");
  }
  open() {
    this.#view.open();
  }
  /** Close the panel. `isTracked` tells PX, but not the listeners of the page. */
  close(isTracked: boolean) {
    if (isTracked && this.#isOpen) {
      this.#requests.trackToggle(false);
    }
    this.#isOpen = false;
    this.#view.close();
  }
  press() {
    if (this.#isOpen) {
      this.close(true);
    } else {
      this.open();
    }
  }
  /** Close a center whose element is not on the page for now. */
  hide() {
    this.close(false);
    this.#container.classList.add("apt-hidden");
  }
  /** Follow the element, which may be a new one. */
  follow(element: Element) {
    this.#element = element;
    this.#container.classList.remove("apt-hidden");
    this.#place();
  }
  #place() {
    const { anchor } = this.config;
    if (!anchor || !this.#element) {
      return;
    }
    const point = pointBeside(this.#element, this.#view.size, anchor);
    const isFixed = anchor.kind === "fixed";
    const { x, y } = this.#container.getBoundingClientRect();
    this.#view.place(
      isFixed ? point : { left: point.left - x, top: point.top - y },
      isFixed
    );
  }
  dispose() {
    this.#ending.abort();
  }
  /** Open an article by its number in PX. */
  openArticle(id: string) {
    const known = this.#view.content.entries.find(
      ({ article }) => String(article.articleId) === id
    );
    if (known) {
      this.open();
      this.#view.openEntry(known);
      return;
    }
    this.#requests.articleById(id, {
      onAnswer: (answer) => {
        const { articleBodyHtml, articleTitleHtml, linkUrl, title, ...rest } =
          fieldsOf(answer);
        this.open();
        this.#view.openEntry(
          entryOf({
            article: {
              ...rest,
              bodyHtml: articleBodyHtml,
              linkUrl,
              titleHtml: articleTitleHtml,
            },
            displayName: title,
            entryType: "ARTICLE",
            id: rest.id,
          })
        );
      },
    });
  }
  readonly toggled = (
    isOpen: boolean,
    isTracked: boolean,
    taskList?: string,
    state?: string
  ) => {
    if (isOpen) {
      this.#place();
    }
    const isChanged = this.#isOpen !== isOpen;
    this.#isOpen = isOpen;
    if (!isTracked || !(isChanged || state)) {
      return;
    }
    this.#requests.trackToggle(isOpen, taskList, state);
    if (isChanged) {
      this.#emit(isOpen ? "kcOpened" : "kcClosed", {});
    }
  };
  #emit(name: string, details: Fields) {
    this.#parts.host.hub.emit(name, { ...details, kcId: this.config.id });
  }
  readonly callFunction = ({ link }: Entry) => {
    const { settings } = this.#parts.host;
    const name = textOf(link.funcName) ?? "";
    if (settings.list("kcAllowedFuncNames").includes(name)) {
      callByName(name, link.funcPayload);
    }
  };
  readonly feedback = (details: Fields) =>
    this.#parts.sendFeedback({ ...details, kcId: this.config.id });
  readonly openEngagement = (entry: Entry, { search }: Finding) => {
    const { engagements, host, store } = this.#parts;
    const { category, engagementId, recommendation, target } = entry;
    store.set("apt.kcCatId", category);
    store.set("apt.recId", String(recommendation));
    const { href } = window.location;
    const wanted = target ? resolveAddress(href, target) : href;
    const address = canVisit(wanted) ? wanted : href;
    if (address === href) {
      if (this.config.isFirst) {
        this.close(false);
      }
      engagements.open(engagementId, {
        article: recommendation,
        category,
        center: this.config.id,
        search,
      });
      return;
    }
    keepDemand(engagementId, store);
    // A page that only changes its address never starts PX again.
    host.hub.once("pageview", () => engagements.arrive()());
    window.location.href = address;
  };
  readonly openLink = (
    { link, recommendation }: Entry,
    { search }: Finding
  ) => {
    this.#requests.trackLink(
      String(link.id),
      { recommendation, search },
      this.refresh
    );
    const address = resolveAddress(
      window.location.href,
      textOf(link.linkUrl) ?? ""
    );
    if (!canVisit(address)) {
      return;
    }
    if (link.target === "CURR_TAB") {
      window.location.href = address;
    } else {
      window.open(address, "_blank", "noopener");
    }
  };
  readonly searched = (text: string) => {
    if (text) {
      this.#emit("kcSearch", { searchTerms: text });
    }
  };
  readonly viewArticle = (entry: Entry, { search }: Finding) => {
    const { article, category, id, recommendation, taskList } = entry;
    this.#requests.trackArticle(
      id,
      category,
      { recommendation, search },
      taskList,
      this.refresh
    );
    this.#emit(
      "articleView",
      Object.fromEntries([
        ["articleId", id],
        ["categoryId", category],
        ["articleUrl", ""],
        ["articleLink", article.linkUrl],
      ])
    );
  };
  readonly viewResult = (result: Fields, finding: Finding) => {
    const { id, url } = result;
    this.#requests.trackExternal(result, finding);
    // The original forgets here that the panel is open. An engagement that
    // closes it afterwards is not counted, but a person who does so is.
    this.#isOpen = undefined;
    this.#emit("articleView", { articleId: id, articleUrl: url });
  };
}
