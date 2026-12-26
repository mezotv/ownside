import { every, later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import { BadgeStore, badgeIdOf, forgetBadges } from "./badge-store.js";
import type { BadgeTools, LoadIcon } from "./badge.js";
import { Badge } from "./badge.js";
import { contentOf } from "./content-markup.js";
import type { EngagementHost } from "./engagement.js";
import { matchesRules } from "./rules.js";
import { styleElement } from "./scoped-css.js";
import type { Settings } from "./settings.js";
import { isBlank } from "./text.js";
import { withCacheKey } from "./transport.js";

const minute = 60_000;
const iconNames = [
  "announce",
  "bulb",
  "cap",
  "exclam",
  "question",
  "flag",
  "guide",
  "arrow",
  "badge",
  "check",
  "cross",
  "dash",
  "feedback",
  "info",
  "nps",
  "star",
  "tooltip",
];
/** Load each icon as a picture without code. */
const iconLoader = ({ settings, transport }: EngagementHost): LoadIcon => {
  const loaded = new Map<string, Element>();
  return (name, onLoaded) => {
    const show = (icon: Element) => onLoaded(document.importNode(icon, true));
    const known = loaded.get(name);
    if (known) {
      show(known);
      return;
    }
    const file = iconNames[Number(name.replace("BADGE_ICON_", "")) - 1];
    if (!file) {
      return;
    }
    const work = async () => {
      const text = await transport.readText(
        `${settings.content}/images/badge/types/${file}.svg`
      );
      const [icon] = contentOf(text ?? "", settings).children;
      if (icon) {
        loaded.set(name, icon);
        show(icon);
      }
    };
    void work();
  };
};
const belongs = ({ sdkRules }: Fields, settings: Settings) =>
  isBlank(sdkRules) || matchesRules(sdkRules, window.location.href, settings);
/** Changes of the page itself. What PX draws does not count. */
const isRelevant = ({ target }: MutationRecord) => {
  const name =
    target instanceof Element ? (target.getAttribute("class") ?? "") : "";
  return !name.includes("apt") && !name.includes("px-");
};

/** Open the engagement that a badge stands for. */
export type OpenBadge = (id: string, elementId: string) => void;

/** Draws the badges of the session and keeps them beside their elements. */
export class Badges {
  readonly #badges = new Map<Value, Badge>();
  readonly #host: EngagementHost;
  readonly #known = new Map<Value, Fields>();
  readonly #store: BadgeStore;
  readonly #tools: BadgeTools;
  #isWaiting = false;
  #observer: MutationObserver | undefined;
  constructor(host: EngagementHost, open: OpenBadge) {
    const { hub, settings, signal, visitor } = host;
    this.#host = host;
    this.#store = new BadgeStore(() => visitor.sessionId);
    this.#tools = {
      loadIcon: iconLoader(host),
      onOpen: (badge) => {
        open(String(badge.item.engagementId), badge.elementId);
        if (badge.isSingle) {
          this.#forget(badge.id);
        }
      },
      settings,
    };
    hub.on("answer", (answer) => {
      if (settings.is("enableBadge")) {
        this.add(fieldsOf(answer).badgeData);
      }
    });
    hub.on("pageview", () => this.#apply());
    hub.on("frameElement", () => this.#follow());
    hub.on("reset", () => this.clear());
    hub.on("started", () => this.#start());
    signal.addEventListener("abort", () => this.#stop(), { once: true });
  }
  /** Show the badges that earlier pages of the session received. */
  #start() {
    const { settings, signal } = this.#host;
    if (!settings.is("enableBadge")) {
      return;
    }
    const pause = settings.number("badgeRefreshInterval") * minute;
    every(signal, pause, () => this.#refresh());
    const items = this.#store.read();
    if (items.length === 0) {
      return;
    }
    const style = styleElement(
      ".apt-badge.apt-badge--hidden { display: none; }",
      settings
    );
    settings.root.append(style);
    signal.addEventListener("abort", () => style.remove(), { once: true });
    this.#learn(items);
    later(this.#host.run.signal, 0, () => this.#drawAll(items));
  }
  #learn(items: Fields[]) {
    for (const item of items) {
      this.#known.set(badgeIdOf(item), item);
    }
    this.#observe();
  }
  /** Draw the badges of an answer and keep them for the next pages. */
  add(data: Value) {
    const items = listOf(fieldsOf(data).badges).map((item) => fieldsOf(item));
    if (items.length === 0) {
      return;
    }
    const { cipher, run } = this.#host;
    if (!cipher.isOn) {
      this.#show(items);
      return;
    }
    const { signal } = run;
    const work = async () => {
      const prepared = await cipher.badges(items);
      if (!signal.aborted) {
        this.#show(prepared);
      }
    };
    void work();
  }
  #show(items: Fields[]) {
    this.#learn(items);
    this.#store.add(items);
    this.#drawAll(items);
  }
  #drawAll(items: Fields[]) {
    for (const item of items) {
      const id = badgeIdOf(item);
      this.#badges.get(id)?.destroy();
      this.#badges.delete(id);
      if (belongs(item, this.#host.settings)) {
        this.#draw(new Badge(item, this.#tools));
      }
    }
  }
  #draw(badge: Badge) {
    this.#badges.set(badge.id, badge);
    if (badge.draw() && this.#store.view(badge.id)) {
      this.#reportView(badge.item);
    }
  }
  #reportView(item: Fields) {
    const { globalContext, settings, transport, visitor } = this.#host;
    const badge = fieldsOf(item.badgeSettings);
    const parameters = Object.fromEntries<Value>([
      ...Object.entries(visitor.facts),
      ["ei", item.engagementId],
      ["ecoi", badge.deviceContentId || null],
      ["evi", badge.matchEventId || null],
      ["acci", null],
      ["exi", item.executionId],
      ["ext", Date.now()],
      ["at", "b"],
      ["bi", badge.id],
      ["gcx", JSON.stringify(globalContext.value)],
    ]);
    transport.send(`${settings.api}/v1/badge/track`, { parameters });
  }
  /** Show and remove badges as the address changes. */
  #apply() {
    for (const [id, item] of this.#known) {
      const shown = this.#badges.get(id);
      if (!belongs(item, this.#host.settings)) {
        shown?.destroy();
        this.#badges.delete(id);
      } else if (!shown) {
        this.#draw(new Badge(item, this.#tools));
      }
    }
    this.#follow();
  }
  /** Move the badges, and draw those whose elements are new on the page. */
  #follow() {
    for (const badge of this.#badges.values()) {
      if (badge.isDrawn) {
        badge.follow();
      } else {
        this.#draw(badge);
      }
    }
  }
  #observe() {
    if (this.#observer) {
      return;
    }
    const { settings, signal } = this.#host;
    this.#observer = new MutationObserver((records) => {
      if (
        this.#isWaiting ||
        this.#badges.size === 0 ||
        !records.some((record) => isRelevant(record))
      ) {
        return;
      }
      this.#isWaiting = true;
      later(signal, settings.number("badgeRepositionInterval"), () => {
        this.#isWaiting = false;
        this.#follow();
      });
    });
    this.#observer.observe(settings.root, {
      attributeFilter: ["style", "class"],
      attributes: true,
      childList: true,
      subtree: true,
    });
  }
  /** Ask PX which badges changed or ended since they were drawn. */
  #refresh() {
    const items = this.#store.read();
    if (items.length === 0 && this.#badges.size === 0) {
      return;
    }
    const { settings, transport, visitor } = this.#host;
    const body = {
      aptrinsicId: visitor.id,
      sdkBadges: items.map(({ badgeSettings }) => {
        const { id, version } = fieldsOf(badgeSettings);
        return { id, version };
      }),
    };
    transport.send(
      `${settings.api}/v1/badges/full/sync`,
      { body, isJson: true, parameters: withCacheKey(visitor.facts) },
      ({ removed, updated }) => this.#update(listOf(removed), listOf(updated))
    );
  }
  #update(removed: Value[], updated: Value[]) {
    for (const id of removed) {
      this.#forget(id);
    }
    const items = this.#store.read();
    const known = updated
      .map((value) => fieldsOf(value))
      .filter((item) =>
        items.some((other) => badgeIdOf(other) === badgeIdOf(item))
      );
    if (known.length > 0) {
      this.#learn(known);
      this.#drawAll(known);
      this.#store.write(
        items.map(
          (item) =>
            known.find((other) => badgeIdOf(other) === badgeIdOf(item)) ?? item
        )
      );
    }
  }
  #forget(id: Value) {
    this.#store.write(
      this.#store.read().filter((item) => badgeIdOf(item) !== id)
    );
    this.#known.delete(id);
    this.#badges.get(id)?.destroy();
    this.#badges.delete(id);
  }
  #stop() {
    this.#observer?.disconnect();
    this.#observer = undefined;
    for (const badge of this.#badges.values()) {
      badge.destroy();
    }
    this.#badges.clear();
    this.#known.clear();
  }
  clear() {
    this.#stop();
    forgetBadges();
  }
}
