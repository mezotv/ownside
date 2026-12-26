import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import type { Campaign, Link } from "./account.js";
import { attributesOf } from "./audience.js";
import { createCampaigns, matchesPath } from "./campaign-rules.js";
import type { Context } from "./state.js";

export interface Bubble {
  campaign?: Campaign | undefined;
  images: { alt: string; url: string }[];
  /** The answer that a click asks for. */
  responseId?: string | undefined;
  links: Link[];
  /** Values that the page passed for the text. */
  params?: Fields | undefined;
  texts: string[];
}
export interface ProactiveState {
  bubble?: Bubble | undefined;
  emoji?: string | undefined;
}

const second = 1000;
const fill = (text: string, values: Fields) =>
  text.replaceAll(/\{\{\s*(?<name>[\w.-]+)\s*\}\}/gu, (match, name: string) => {
    const value = values[name];
    return value === undefined || value === null ? match : String(value);
  });

/** Messages that invite the visitor before a chat starts. */
export const createProactive = (
  context: Context,
  options: { hasStarted: () => boolean; visible: boolean }
) => {
  const { account, fields, labels, page, publish, state, wire } = context;
  const campaigns = createCampaigns(account.handle, account.campaigns);
  const shown: ProactiveState = {};
  let last = "";
  let matched = "";
  let timers = createScope();
  context.scope.add(() => timers.dispose());

  const messagesOf = (campaign: Campaign, params: Fields) => {
    const list =
      campaign.messages[labels.language] ??
      campaign.messages[account.language] ??
      campaign.messages.en ??
      Object.values(campaign.messages)[0];
    const values = { ...campaign.params, ...params };
    return [list]
      .flat()
      .flatMap((item) => textOf(item) ?? [])
      .map((text) => fill(text, values));
  };
  const hide = () => {
    shown.bubble = undefined;
    shown.emoji = undefined;
    context.changed();
  };
  const show = (campaign: Campaign, params: Fields = {}) => {
    const images =
      campaign.images[labels.language] ??
      campaign.images[account.language] ??
      campaign.images.en ??
      [];
    shown.bubble = {
      campaign,
      images,
      links: campaign.links,
      params: Object.keys(params).length > 0 ? params : undefined,
      texts: messagesOf(campaign, params),
    };
    context.changed();
    publish("ada:campaigns:shown", { campaignKey: campaign.key });
    wire.call("proactive_conversations/shown", {
      json: { proactive_conversation_key: campaign.key },
      method: "POST",
    });
  };

  const introduce = () => {
    const { intro } = account;
    if (!intro || fields.plain.introShown === true) {
      return;
    }
    const path = URL.canParse(page.url) ? new URL(page.url).pathname : "";
    if (!matchesPath(intro.paths, path)) {
      return;
    }
    const delay = intro.emoji ? intro.delay || 1 : intro.delay;
    timers.timeout(() => {
      if (state.opened || options.hasStarted()) {
        return;
      }
      fields.plain.introShown = true;
      if (intro.emoji) {
        shown.emoji = intro.body;
      } else {
        shown.bubble = {
          images: intro.image ? [intro.image] : [],
          links: intro.cta ? [intro.cta] : [],
          responseId: intro.responseId || undefined,
          texts: [intro.body],
        };
      }
      context.changed();
      if (intro.duration) {
        timers.timeout(hide, intro.duration * second);
      }
    }, delay * second);
  };

  const match = () =>
    campaigns.match(
      page.url,
      attributesOf(navigator.userAgent, labels.language, fields.plain)
    );
  const schedule = (campaign: Campaign) => {
    matched = page.url;
    campaigns.remember(campaign);
    timers.timeout(() => {
      if (!state.opened) {
        show(campaign);
      }
    }, campaign.delay * second);
  };
  const evaluate = () => {
    if (!options.visible || page.url === last) {
      return;
    }
    const isNavigation = last !== "";
    last = page.url;
    timers.dispose();
    timers = createScope();
    if (state.opened || options.hasStarted()) {
      return;
    }
    if (isNavigation) {
      hide();
      fields.plain.introShown = false;
    }
    const campaign = match();
    if (campaign) {
      schedule(campaign);
    } else {
      matched = "";
      introduce();
    }
  };
  /** New meta fields can make the visitor part of an audience. */
  const reconsider = () => {
    if (
      !options.visible ||
      page.url === matched ||
      state.opened ||
      options.hasStarted() ||
      !account.campaigns.some(({ audience }) => audience)
    ) {
      return;
    }
    const campaign = match();
    if (campaign) {
      last = page.url;
      timers.dispose();
      timers = createScope();
      schedule(campaign);
    }
  };

  return {
    /** Remove the bubble. Only a visitor's choice counts as a dismissal. */
    close(byVisitor = false) {
      const key = shown.bubble?.campaign?.key;
      if (byVisitor) {
        fields.plain.introShown = true;
        if (key) {
          publish("ada:campaigns:dismissed", { campaignKey: key });
        }
      }
      timers.dispose();
      timers = createScope();
      hide();
    },
    evaluate,
    reconsider,
    get shown(): Readonly<ProactiveState> {
      return shown;
    },
    trigger(messageKey: string, params: Fields = {}) {
      const campaign = campaigns.find(messageKey);
      if (!campaign) {
        console.warn(`[Ada] There is no proactive message "${messageKey}".`);
        return;
      }
      if (options.visible && !state.opened) {
        timers.dispose();
        timers = createScope();
        show(campaign, params);
      }
    },
  };
};
export type Proactive = ReturnType<typeof createProactive>;
