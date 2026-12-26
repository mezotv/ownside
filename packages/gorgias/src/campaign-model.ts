import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import { markupContent } from "./content.js";
import { convertPage } from "./features.js";
import { keys } from "./storage.js";

export interface Trigger {
  type: string;
  operator: string;
  value: Value;
}
interface Pause {
  value: number;
  unit: string;
}
export interface Campaign {
  id: string;
  name: string;
  agent?: { name: string; avatar?: string | undefined };
  attachments: Fields[];
  created: number;
  /** The page gave no list of attachments at all. */
  isBare?: boolean;
  delay: number;
  /** Light campaigns run on accounts without a paid Convert plan. */
  isLight?: boolean;
  language?: string | undefined;
  message: { html: string; text: string };
  noReply: boolean;
  /** The page or an agent opens this campaign, which has only this trigger. */
  manual?: Fields[];
  source?: string | undefined;
  pause?: Pause | undefined;
  most?: number | undefined;
  schedule?: Fields | undefined;
  triggers: Trigger[];
  variant?: string | undefined;
}

const seconds = new Map([
  ["hours", 3600],
  ["minutes", 60],
  ["seconds", 1],
]);
export const secondsOf = ({ unit, value }: Pause) =>
  value * (seconds.get(unit) ?? 1);
export const readPause = (source: Value): Pause | undefined => {
  const { unit, value } = fieldsOf(source);
  const amount = numberOf(value);
  return amount === undefined
    ? undefined
    : { unit: textOf(unit) ?? "seconds", value: amount };
};

const readTrigger = (source: Fields): Trigger => {
  const type = textOf(source.type) ?? textOf(source.key) ?? "";
  const operator = textOf(source.operator) ?? "";
  const operators = new Map([
    ["containsAll", "eq"],
    ["containsAny", "contains"],
  ]);
  if (source.type !== undefined) {
    // Convert keeps the choice of these two in the value.
    if (type === "business_hours" || type === "device_type") {
      return { operator: textOf(source.value) ?? "", type, value: null };
    }
    if (type === "cart_product_tags") {
      return {
        operator: operators.get(operator) ?? operator,
        type: "current_product_tags",
        value: source.value,
      };
    }
  }
  return {
    operator: operators.get(operator) ?? operator,
    type,
    value: source.value,
  };
};

/** Triggers of a campaign that only the page or an agent opens. */
const readManual = (triggers: Fields[]) => {
  const [first] = triggers;
  const isManual =
    triggers.length === 1 && (first?.key ?? first?.type) === "manual";
  return isManual ? triggers : undefined;
};

const readAgent = (source: Fields) => {
  const given = fieldsOf(source.agent);
  const meta = fieldsOf(source.meta);
  const name = textOf(given.name) ?? textOf(meta.agentName);
  return name
    ? { avatar: textOf(given.avatarUrl) ?? textOf(meta.agentAvatarUrl), name }
    : undefined;
};

/** Read a campaign of Convert, of the account, or of the page API. */
export const readCampaign = (value: Value): Campaign | undefined => {
  const source = fieldsOf(value);
  const id =
    textOf(source.id) ?? (numberOf(source.id)?.toString() || undefined);
  if (!id) {
    return undefined;
  }
  const meta = fieldsOf(source.meta);
  const message = fieldsOf(source.message);
  const html = textOf(source.message_html) ?? textOf(message.html) ?? "";
  const agent = readAgent(source);
  const triggers = listOf(source.triggers).map(fieldsOf);
  const manual = readManual(triggers);
  return {
    ...(agent && { agent }),
    attachments: listOf(source.attachments).map(fieldsOf),
    created: Date.parse(textOf(source.created_datetime) ?? "") || 0,
    delay: numberOf(meta.delay) ?? 0,
    id,
    ...(manual && { manual }),
    ...(source.attachments === undefined &&
      source.message_html === undefined && { isBare: true }),
    ...(source.message_html !== undefined && {
      isLight: source.is_light === true,
    }),
    language: textOf(source.language),
    message: {
      html,
      text:
        textOf(source.message_text) ??
        textOf(message.text) ??
        markupContent(html).text,
    },
    most: numberOf(fieldsOf(meta.maxCampaignDisplaysInSession).value),
    name: textOf(source.name) ?? "",
    noReply: meta.noReply === true,
    pause: readPause(meta.minimumTimeBetweenCampaigns),
    schedule: isFields(source.schedule) ? source.schedule : undefined,
    source: textOf(source.source),
    triggers: triggers.map(readTrigger),
  };
};

/** Give each visitor one version of a tested campaign, always the same one. */
const withVariant = (app: App, source: Fields): Fields => {
  const variants = listOf(source.variants).map(fieldsOf);
  if (variants.length === 0 || !app.account.flag("convert-ab-variants")) {
    return source;
  }
  const seed =
    (textOf(source.id) ?? "").slice(0, 4) + app.identity.guestId().slice(0, 4);
  const place = Number.parseInt(seed, 16) % (variants.length + 1);
  const variant = variants[place];
  return variant
    ? {
        ...source,
        attachments: variant.attachments ?? [],
        message_html: variant.message_html,
        message_text: variant.message_text,
        variant_id: variant.id,
      }
    : { ...source, variant_id: source.id };
};

/** Campaigns of Convert's page bundle, or those the site passed. */
export const listCampaigns = (app: App): Campaign[] => {
  const page = convertPage();
  const { usage_status: usage } = fieldsOf(page.subscription);
  const given = app.options.convert?.campaigns;
  return (given ?? (usage === undefined ? [] : listOf(page.campaigns)))
    .map(fieldsOf)
    .filter(
      (source) =>
        given !== undefined || usage === "ok" || source.is_light === true
    )
    .map((source) => withVariant(app, source))
    .map((source) => {
      const campaign = readCampaign(source);
      const variant = textOf(source.variant_id);
      return campaign && variant ? { ...campaign, variant } : campaign;
    })
    .filter(isPresent);
};

/** A store can keep a share of its visitors without campaigns, to compare sales. */
export const isWithheld = (app: App, id: string) => {
  const test = fieldsOf(convertPage().ab_test);
  const settings = fieldsOf(test.configuration);
  if (test.active !== true || !listOf(settings.campaigns).includes(id)) {
    return;
  }
  const known = app.storage.get(keys.campaignGroup);
  if (known === "display" || known === "hide") {
    return known;
  }
  const group =
    Math.random() < (numberOf(settings.ratio) ?? 0.9) ? "display" : "hide";
  app.storage.set(keys.campaignGroup, group);
  return group;
};

export const describeCampaign = (
  { features }: App,
  { id, isLight, name, variant }: Campaign,
  group?: string
): Fields => ({
  ab_revenue_variant: (features.convert() && variant) || group,
  campaign_id: id,
  campaign_is_light: isLight,
  campaign_name: name,
});
