import { memberOf } from "@ownside/core/forms";

import type { Page } from "./page.js";
import type { Settings } from "./settings.js";
import {
  addParameter,
  cleanDomain,
  decode,
  matchesSite,
  removeParameter,
  sameHost,
} from "./url.js";
import { visitorParameter } from "./visitor.js";

export type LinkType = "download" | "link";
type Link = HTMLAnchorElement | HTMLAreaElement;

const scripted =
  /^(?:javascript|vbscript|jscript|mocha|livescript|ecmascript|mailto|tel):/iu;
const isLink = (node: Element): node is Link =>
  node.matches("a, area") && "origin" in node;
const linkOf = (node: Element): Link | undefined => {
  let current: Element | null = node;
  while (current) {
    if (isLink(current)) {
      return current;
    }
    current = memberOf(current, "parentElement");
  }
};
const hasClass = (node: Element, name: string, extra: readonly string[]) =>
  new RegExp(
    `(?:^| )(?:${[`(?:piwik|matomo)[_-]${name}`, ...extra].join("|")})(?: |$)`,
    "u"
  ).test(node.getAttribute("class") ?? "");

interface LinkActions {
  /** The parameter value that hands the visitor to another domain. */
  linkValue: () => string;
  track: (url: string, type: LinkType, source: Element) => void;
}

/** Find downloads, links to other sites and links to other domains of the site. */
export class Links {
  readonly #actions: LinkActions;
  readonly #page: Page;
  readonly #settings: Settings;
  #pressed: Link | undefined;

  constructor(page: Page, settings: Settings, actions: LinkActions) {
    this.#page = page;
    this.#settings = settings;
    this.#actions = actions;
  }

  #isTracker(url: string) {
    const { trackerUrl } = this.#settings;
    return Boolean(trackerUrl) && url.startsWith(trackerUrl);
  }

  #isOwn(link: Link) {
    return matchesSite(link.hostname, link.pathname, this.#settings.domains);
  }

  classify(node: Element) {
    const link = linkOf(node);
    if (
      !link?.hasAttribute("href") ||
      scripted.test(link.href) ||
      this.#isTracker(link.href)
    ) {
      return;
    }
    const { href } = link;
    const settings = this.#settings;
    const result = (type: LinkType) => ({ href, type });
    if (hasClass(link, "link", settings.linkClasses)) {
      return result("link");
    }
    const files = new RegExp(
      String.raw`\.(?:${settings.downloadExtensions.join("|")})(?:[?&#]|$)`,
      "iu"
    );
    if (
      link.hasAttribute("download") ||
      hasClass(link, "download", settings.downloadClasses) ||
      files.test(href)
    ) {
      return result("download");
    }
    return this.#isOwn(link) ? undefined : result("link");
  }

  #connect(link: Link) {
    const href = link.getAttribute("href") ?? "";
    if (
      !/^(?:https?:)?\/\//u.test(href) ||
      !this.#isOwn(link) ||
      sameHost(this.#settings.domain, cleanDomain(link.hostname)) ||
      this.#isTracker(href)
    ) {
      return;
    }
    const value = this.#actions.linkValue();
    if (value) {
      link.setAttribute(
        "href",
        addParameter(
          removeParameter(href, visitorParameter),
          visitorParameter,
          value
        )
      );
    }
  }

  #follow(link: Link) {
    const found = this.classify(link);
    if (found) {
      this.#actions.track(decode(found.href), found.type, link);
    } else if (this.#settings.crossDomain) {
      this.#connect(link);
    }
  }

  #target(event: MouseEvent) {
    const link =
      event.target instanceof Element ? linkOf(event.target) : undefined;
    return link && !hasClass(link, "ignore", this.#settings.ignoreClasses)
      ? link
      : undefined;
  }

  /** Watch an element. Also count middle clicks and context menus by default. */
  watch(element: EventTarget, everyButton = true, capture = false) {
    const listen = (
      name: "click" | "contextmenu" | "mousedown" | "mouseup",
      task: (link: Link, event: MouseEvent) => void
    ) => {
      this.#page.listen(
        element,
        name,
        (event) => {
          const link = this.#target(event);
          if (link) {
            task(link, event);
          }
        },
        capture
      );
    };
    listen("click", (link, { button }) => {
      if (!everyButton || button !== 1) {
        this.#follow(link);
      }
    });
    if (!everyButton) {
      return;
    }
    listen("mousedown", (link, { button }) => {
      this.#pressed = button === 1 ? link : undefined;
    });
    listen("mouseup", (link, { button }) => {
      if (button === 1 && link === this.#pressed) {
        this.#follow(link);
      }
      this.#pressed = undefined;
    });
    listen("contextmenu", (link) => this.#follow(link));
  }
}
