import type { Fields, Value } from "@ownside/core/values";

import { CUSTOM_PRODUCTS } from "./aliases.js";
import type { CampaignEvents } from "./campaign-events.js";
import type { CampaignSettings, Customization } from "./campaign-settings.js";
import { SHOWN } from "./campaigns.js";
import type { Campaigns } from "./campaigns.js";
import { createCustomizations } from "./customizations.js";
import { debug, LEVEL } from "./debug.js";
import { createElementWatcher, findAll } from "./elements.js";
import { EVENTS } from "./events.js";
import type { Expiry } from "./expiry.js";
import type { Logs } from "./logs.js";
import type { Resolver } from "./resolver.js";
import type { Site } from "./site.js";
import { debounced, isBehavioral } from "./triggers.js";
import type { Triggers } from "./triggers.js";

const marker = "sp-custom-";
const styleClass = "insider-custom-style";
/** These changes mark their elements themselves or have no element. */
const unmarked = new Set([
  "insertedHTML",
  "insertImage",
  "dynamic-category",
  "category",
  "slide",
]);

export interface CampaignParts {
  campaigns: Campaigns;
  expiry: Expiry;
  /** The ID that Insider gave to the visitor's form. */
  leadId: () => Value;
  logs: Logs;
  resolver: Resolver;
  /** Add attributes to the visitor's profile. */
  sendAttributes: (attributes: Fields) => void;
  sendEvent: CampaignEvents;
  triggers: Triggers;
}

const plainId = (id: string) => id.replace(/^c/u, "");
const prefixed = (id: string) => (id.includes("c") ? id : `c${id}`);
/** Marks look like "sp-custom-<campaign>-<record>". */
const marksOf = (element: Element) =>
  [...element.classList].filter((name) => name.includes(marker));
const campaignOf = (mark: string) => mark.split("-")[2] ?? "";
const similarClass = ({ id, recordId }: Customization) => `${id}-${recordId}`;

/** Mark elements, unless the first one already has a mark of the campaign. */
const mark = (elements: Element[], name: string) => {
  const start = `${marker}${campaignOf(name)}`;
  // Insider only looks at the first element.
  if (!elements[0]?.getAttribute("class")?.startsWith(start)) {
    for (const element of elements) {
      element.classList.add(name);
    }
  }
};
const unmark = (name: string) => {
  for (const element of findAll(`.${CSS.escape(name)}`)) {
    element.classList.remove(name);
  }
};
const appendStyle = ({ css, id }: CampaignSettings) => {
  if (!css) {
    return false;
  }
  const name = `insider-custom-css-${id}`;
  document.querySelector(`style#${CSS.escape(name)}`)?.remove();
  const style = document.createElement("style");
  style.id = name;
  style.type = "text/css";
  // Insider also sets the property's name as an attribute.
  style.setAttribute("classname", styleClass);
  style.className = styleClass;
  style.textContent = css;
  document.head.append(style);
  debug("CSS appended: %s", LEVEL.info, id);
  return true;
};

/** Run the campaigns of the page editor, which change the page itself. */
export const createCustomCampaigns = (site: Site, parts: CampaignParts) => {
  const { bus, memory, signal } = site;
  const { campaigns, expiry, logs, resolver, sendEvent, triggers } = parts;
  const customizations = createCustomizations(
    signal,
    site.settings.rules.slider
  );
  const watcher = createElementWatcher(signal);
  const visible: CampaignSettings[] = [];
  let tracksClicks = false;

  const logImpression = (campaign: CampaignSettings, type: string) => {
    const { id } = campaign;
    campaigns.record(id, SHOWN);
    logs.sendCustom({ campId: id, type }, { keepAlive: true });
    memory.displayed.add(id);
    sendEvent(campaign, "onsite_impression");
  };
  const impress = (campaign: CampaignSettings) => {
    const { hbie, id } = campaign;
    if (hbie) {
      logImpression(campaign, "impression-hit");
    } else if (!memory.displayed.has(id) && !campaigns.status(id)[SHOWN]) {
      bus.dispatch("campaign:impression:log:sent", campaign);
      logImpression(campaign, "impression");
    }
  };
  const announce = (campaign: CampaignSettings) => {
    if (!visible.some(({ id }) => id === campaign.id)) {
      visible.push(campaign);
      bus.dispatch(EVENTS.customCampaignShown, campaign);
    }
  };

  const logClick = (name: string, element: Element, isRedirect: boolean) => {
    const { 2: plain = "", 3: record = "" } = name.split("-");
    const id = prefixed(plain);
    const campaign = campaigns.get(id);
    if (campaigns.get(plain)?.idet) {
      return;
    }
    if (!(campaign?.hbie && memory.joined.has(id))) {
      memory.joined.add(id);
      logs.sendCustom(
        {
          campId: id,
          customSubId: record,
          otherProperties: {
            hasImage: element.querySelector("img") !== null,
            isRedirect,
            text: element.textContent?.trim() ?? "",
          },
          type: campaign?.hbie ? "camp-step-click" : "join",
        },
        { keepAlive: true }
      );
      sendEvent(campaign, "onsite_click");
    }
    campaigns.record(id, "joined");
  };
  const logClicks = (element: Element, isRedirect = false) => {
    const link = isRedirect ? null : element.closest(`a[class*="${marker}"]`);
    // The link around the element logs its own campaigns.
    const known = new Set((link ? marksOf(link) : []).map(campaignOf));
    for (const name of marksOf(element)) {
      if (!known.has(campaignOf(name))) {
        known.add(campaignOf(name));
        logClick(name, element, isRedirect);
      }
    }
  };
  const followClicks = () => {
    if (tracksClicks) {
      return;
    }
    tracksClicks = true;
    let clicked: Element | undefined;
    const log = debounced(signal, 250, () => {
      if (clicked && clicked.tagName !== "A") {
        logClicks(clicked);
      }
    });
    bus.on<Element>(signal, EVENTS.elementClick, (element) => {
      clicked = element;
      log();
    });
    document.addEventListener(
      "click",
      ({ target }) => {
        const link =
          target instanceof Element
            ? target.closest(`a[class*="${marker}"]`)
            : null;
        if (link) {
          logClicks(link, true);
        }
      },
      { signal }
    );
  };

  /** The control group sees nothing, but its clicks count as well. */
  const showControlGroup = (campaign: CampaignSettings) => {
    const builder = campaigns.builderOf(campaign.id) ?? "";
    const name = `${marker}${campaign.id}-${Date.now()}`;
    for (const { type, vi } of campaigns.variations(builder)) {
      const changes = type === "cg" ? [] : (campaigns.get(vi)?.cl ?? []);
      for (const { asea, selectorString } of changes) {
        watcher.whenFound(
          selectorString,
          () => mark(findAll(selectorString), name),
          { repeats: asea ?? false }
        );
      }
    }
    const first = campaigns.firstVariation(builder);
    const changes = first ? (campaigns.get(first.vi)?.cl ?? []) : [];
    if (campaign.hasCode || changes.length === 0) {
      impress(campaign);
    } else {
      for (const { selectorString } of changes) {
        watcher.whenFound(selectorString || "body", () => impress(campaign));
      }
    }
    bus.dispatch(EVENTS.customCampaignShown, campaign);
  };

  const runCode = ({ id, pa, run }: CampaignSettings) => {
    if (!run) {
      return false;
    }
    try {
      run();
      debug("JS evaluated: %s", LEVEL.debug, id);
      return true;
    } catch (error) {
      site.reporter.report(
        error instanceof Error ? error : new Error(String(error)),
        { campaignId: id, productAlias: pa }
      );
      return false;
    }
  };
  const customize = (campaign: CampaignSettings, change: Customization) => {
    const { asea, id, selectorString, type } = change;
    const again = similarClass(change);
    const selector = asea ? `${selectorString}:not(.${again})` : selectorString;
    watcher.whenFound(
      selector || "body",
      (found) => {
        const task = customizations.create(change, found);
        if (!task) {
          return;
        }
        task.apply();
        announce(campaign);
        if (!unmarked.has(type)) {
          mark(findAll(selectorString), id);
        }
        impress(campaign);
        if (asea) {
          for (const element of found) {
            element.classList.add(again);
          }
        }
        expiry.update(campaign);
      },
      { repeats: asea ?? false }
    );
  };
  const display = (campaign: CampaignSettings) => {
    if (
      isBehavioral(campaign) &&
      visible.some((other) => isBehavioral(other))
    ) {
      return;
    }
    followClicks();
    if (campaigns.isControlGroup(campaign.id)) {
      showControlGroup(campaign);
      expiry.update(campaign);
      return;
    }
    const hasStyle = appendStyle(campaign);
    if (runCode(campaign) || hasStyle) {
      impress(campaign);
      announce(campaign);
    }
    expiry.update(campaign);
    const changes = campaign.cl ?? [];
    if (changes.length === 0) {
      announce(campaign);
    }
    for (const change of changes) {
      customize(campaign, change);
    }
  };

  return {
    /** Undo the changes, for example because the page changed. */
    restore() {
      for (const style of findAll(`.${styleClass}`)) {
        style.remove();
      }
      for (const { cl: changes = [], id } of visible.splice(0)) {
        if (findAll(`[class*="${marker}${plainId(id)}"]`).length === 0) {
          return;
        }
        for (const change of changes.toReversed()) {
          customizations.undo(change);
          unmark(change.id);
          unmark(similarClass(change));
        }
      }
    },
    show(campaign: CampaignSettings) {
      if (campaign.idet) {
        bus.dispatch(EVENTS.designEditorShow, campaign.id);
        return;
      }
      triggers.show(
        campaign,
        debounced(signal, campaign.tto ?? 0, () => display(campaign))
      );
    },
    showAll() {
      for (const campaign of resolver.resolve(
        site.settings.campaigns.custom,
        CUSTOM_PRODUCTS
      )) {
        this.show(campaign);
      }
    },
  };
};
export type CustomCampaigns = ReturnType<typeof createCustomCampaigns>;
