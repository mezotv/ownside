import { later } from "@ownside/core/client";
import { fieldsOf, isFields, parseFields, textOf } from "@ownside/core/values";

import type { CampaignSettings } from "../campaign-settings.js";
import type { CampaignParts } from "../custom-campaigns.js";
import { debug, LEVEL } from "../debug.js";
import { createElementWatcher, findAll, removeElement } from "../elements.js";
import { EVENTS } from "../events.js";
import type { Site } from "../site.js";
import { isBehavioral } from "../triggers.js";
import { createCarrier } from "./carrier.js";
import { cleanHtml } from "./clean-html.js";
import { createCoupons } from "./coupons.js";
import { create, find, setStyle, within, wrapperOf } from "./dom.js";
import type { Rules } from "./dom.js";
import { fillTemplate } from "./dynamic-content.js";
import { followForm } from "./form.js";
import { followKeyboard } from "./keyboard.js";
import { layoutStyles } from "./layouts.js";
import { followNotification } from "./notification.js";
import { addOverlay, OVERLAY } from "./overlay.js";
import { createPageLimit, showsAlways } from "./page-limit.js";
import { anchorOf, isOnPage, locationOf, place } from "./placement.js";
import { templateStyles } from "./styles.js";
import { createTemplateLoader } from "./template-loader.js";
import { createTemplateLogs } from "./template-logs.js";
import type { Template } from "./template-settings.js";
import { createTriggerButton } from "./trigger-button.js";

/** Add style rules to the page, in place of older ones with the same name. */
const addStyle = (name: string, css: string) => {
  if (!css) {
    return;
  }
  for (const old of findAll(`style.${CSS.escape(name)}`)) {
    old.remove();
  }
  const style = document.createElement("style");
  style.id = name;
  style.type = "text/css";
  // Insider also sets the property's name as an attribute.
  style.setAttribute("classname", name);
  style.className = name;
  style.textContent = css;
  document.head.append(style);
};
const addSharedStyles = (isResponsive: boolean) => {
  if (isResponsive && !find("#static-responsive")) {
    addStyle("static-responsive", layoutStyles());
  }
  if (!find("#ins-frameless-css")) {
    addStyle("ins-frameless-css", templateStyles());
  }
};

/** Show the campaigns that have a template: popups, bars, forms, games and stories. */
export const createTemplateCampaigns = (site: Site, parts: CampaignParts) => {
  const { bus, device, signal } = site;
  const { campaigns, expiry, resolver, triggers } = parts;
  const { platform } = device;
  const limit = createPageLimit(site);
  const load = createTemplateLoader(site, campaigns);
  const logs = createTemplateLogs(site, parts);
  const button = createTriggerButton(site, campaigns);
  const coupons = createCoupons(site, { campaigns, logs });
  const carrier = createCarrier(site);
  const watcher = createElementWatcher(signal);
  /** Campaigns that showed over the page. Closing one does not make room for another. */
  const covering = new Map<string, CampaignSettings>();
  const open = new Map<string, AbortController>();
  const { started } = site.memory;
  followKeyboard(signal);

  const remember = (campaign: CampaignSettings) => {
    if (isOnPage(campaign)) {
      covering.set(campaign.id, campaign);
    }
  };
  const hasRoom = (campaign: CampaignSettings) =>
    Boolean(locationOf(campaign).showWithOnPage) ||
    !isOnPage(campaign) ||
    [...covering.values()].every(
      (other) =>
        other.id === campaign.id || locationOf(other).showWithOnPage === true
    );
  const showsNextVisit = ({ id }: CampaignSettings) =>
    Boolean(campaigns.storage(id)?.showToNextVisit);
  const suits = (campaign: CampaignSettings) => {
    const { closed, joined } = campaigns.status(campaign.id);
    const isDue =
      campaign.sae || (!closed && (!joined || showsAlways(campaign)));
    return (
      Boolean(
        isDue &&
        locationOf(campaign).frameless &&
        hasRoom(campaign) &&
        !limit.isReached(campaign)
      ) || showsNextVisit(campaign)
    );
  };

  const remove = (id: string) => {
    bus.dispatch(`auto:close:timeout:clear:${id}`);
    open.get(id)?.abort();
    open.delete(id);
    const names = [
      `.ins-preview-wrapper-${id}`,
      `.ins-sticky-placeholder-${id}`,
      `#${OVERLAY}[data-camp-id="${id}"]`,
    ];
    for (const element of findAll(names.join(","))) {
      removeElement(element);
    }
    bus.dispatch(`info:campaign:closed:${id}`);
  };
  const impress = (template: Template) => {
    const { campaign, data } = template;
    remember(campaign);
    logs.impression(campaign);
    expiry.update(campaign);
    bus.dispatch(EVENTS.infoCampaignShown, { ...campaign, ...data });
  };

  /** Create the three boxes that Insider's style rules expect around a template. */
  const append = ({ campaign, data }: Template, content: DocumentFragment) => {
    const { id } = campaign;
    const box = (name: string) => create({ class: `${name} ${name}-${id}` });
    const wrapper = box("ins-preview-wrapper");
    const frame = box("ins-content-wrapper");
    const notification = box("ins-notification-content");
    setStyle(wrapper, { display: "none", visibility: "hidden" });
    notification.append(content);
    frame.append(notification);
    wrapper.append(frame);
    const own = campaign.ir
      ? parseFields(
          within(wrapper, "#ins-responsive-banner")
            .at(0)
            ?.getAttribute("notification-multiple-settings")
        )?.[platform]
      : undefined;
    const rules: Rules = Object.fromEntries(
      Object.entries(fieldsOf(isFields(own) ? own : data.cssConfig)).map(
        ([name, value]) => [name, String(value)]
      )
    );
    setStyle(notification, rules, "important");
    const controller = new AbortController();
    open.set(id, controller);
    const life = AbortSignal.any([signal, controller.signal]);
    place(wrapper, campaign, { platform, signal: life });
    addStyle(`ins-outer-stylesheet-${id}`, textOf(data.outerCss) ?? "");
    addStyle(`ins-inner-stylesheet-${id}`, textOf(data.innerCss) ?? "");
    bus.dispatch(`campaign:content:appended:${id}`);
    const shown = {
      campaign,
      id,
      life,
      settings: { ...parseFields(JSON.stringify(campaign)), ...data },
      wrapper,
    };
    const tools = { button, coupons, logs, parts, remove, site };
    followNotification(shown, tools);
    followForm(shown, tools, carrier);
    return { life, wrapper };
  };
  /** Run the campaign's own code once. When it shows again, that code gets an event. */
  const runCode = ({ campaign: { id, pa, run } }: Template) => {
    if (started.has(id)) {
      bus.dispatch(`framelessInited${id}`);
      bus.dispatch("framelessInited-notification-center");
      return;
    }
    started.add(id);
    later(signal, 0, () => {
      try {
        run?.();
      } catch (error) {
        site.reporter.report(
          error instanceof Error ? error : new Error(String(error)),
          { campaignId: id, productAlias: pa }
        );
      }
    });
  };
  const display = (template: Template, content: DocumentFragment) => {
    const { campaign, data } = template;
    const { life, wrapper } = append(template, content);
    impress(template);
    button.start(template, life, () => {
      setStyle(wrapper, { display: "block", visibility: "visible" });
      addOverlay(template);
      bus.dispatch(`info:campaign:shown:${campaign.id}`, {
        ...campaign,
        ...data,
      });
      runCode(template);
      limit.add(campaign);
    });
  };

  const present = (template: Template, finished: () => void) => {
    const { campaign, content: html, data } = template;
    const content = cleanHtml(html);
    const isReady =
      hasRoom(campaign) &&
      (!limit.isReached(campaign) || showsNextVisit(campaign)) &&
      fillTemplate(content, data);
    if (!isReady) {
      finished();
      return;
    }
    const anchor = anchorOf(campaign, platform);
    if (campaigns.isControlGroup(campaign.id)) {
      watcher.whenFound(anchor, () => {
        if (hasRoom(campaign)) {
          impress(template);
        }
      });
      finished();
      return;
    }
    watcher.whenFound(anchor, () => {
      if (!wrapperOf(campaign.id)) {
        debug(
          "Campaign reference element loaded. Id: %s",
          LEVEL.warning,
          campaign.id
        );
        display(template, content);
      }
    });
    finished();
  };
  const showCampaign = async (known: CampaignSettings) => {
    expiry.update(known);
    const first = campaigns.isControlGroup(known.id)
      ? campaigns.firstVariation(campaigns.builderOf(known.id) ?? "")
      : undefined;
    const model = first ? campaigns.get(first.vi) : undefined;
    const campaign: CampaignSettings = model
      ? { ...known, hps: model.hps, pageSettings: model.pageSettings }
      : known;
    if (!suits(campaign)) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    const finished = () => resolve(null);
    signal.addEventListener("abort", finished, { once: true });
    addSharedStyles(campaign.pl === "all");
    // A campaign with a delay does not hold up the others.
    if ((campaign.tto ?? 0) > 0) {
      finished();
    }
    load(campaign, (template) => {
      if (!template) {
        finished();
        return;
      }
      triggers.show(campaign, () => present(template, finished));
    });
    await promise;
  };

  /** A control group takes the place of the campaign that it is compared with. */
  const rank = (campaign: CampaignSettings, list: CampaignSettings[]) => {
    const first = campaigns.isControlGroup(campaign.id)
      ? campaigns.firstVariation(campaigns.builderOf(campaign.id) ?? "")
      : undefined;
    const model =
      list.find(({ id }) => first && String(id) === String(first.vi)) ??
      campaign;
    return [
      isBehavioral(campaign) ? 1 : 0,
      model.p ?? 0,
      list.indexOf(model),
    ] as const;
  };
  const showNext = async (queue: CampaignSettings[]) => {
    const [campaign, ...rest] = queue;
    if (campaign && !signal.aborted) {
      await showCampaign(campaign);
      await showNext(rest);
    }
  };

  return {
    logs,
    remove,
    removeAll() {
      for (const controller of open.values()) {
        controller.abort();
      }
      open.clear();
      covering.clear();
      button.remove();
      for (const element of findAll(
        `.ins-preview-wrapper,.ins-sr-api-wrapper,#${OVERLAY},#instory-modal`
      )) {
        removeElement(element);
      }
    },
    async showAll(list: CampaignSettings[], products: readonly string[]) {
      const queue = resolver
        .resolve(list, products)
        .map((campaign) => ({ campaign, rank: rank(campaign, list) }))
        .toSorted(
          (left, right) =>
            left.rank[0] - right.rank[0] ||
            left.rank[1] - right.rank[1] ||
            left.rank[2] - right.rank[2]
        )
        .map(({ campaign }) => campaign);
      const optIn = site.settings.webPush.optInTemplates.campaigns ?? [];
      if (!queue.some(({ id }) => optIn.some((entry) => entry.id === id))) {
        bus.dispatch(EVENTS.noCampaign);
      }
      await showNext(queue);
    },
  };
};
export type TemplateCampaigns = ReturnType<typeof createTemplateCampaigns>;
