import { every, later } from "@ownside/core/client";
import {
  compact,
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { agentName, describeAuthor } from "./authors.js";
import { drawCampaign, drawExtras, isExtra } from "./campaign-card.js";
import { allowsSeveral, createLimits } from "./campaign-limits.js";
import { countsLinks, shortenLinks } from "./campaign-links.js";
import {
  describeCampaign,
  isWithheld,
  listCampaigns,
  readCampaign,
} from "./campaign-model.js";
import type { Campaign } from "./campaign-model.js";
import type { StoredMessage } from "./content.js";
import type { ConvertDatabase } from "./convert-database.js";
import { watchExit } from "./exit-intent.js";
import { isMobile, onConvert } from "./features.js";
import { readProducts } from "./product-data.js";
import { createRules, needsCart, needsProduct, onExit } from "./rules.js";
import { shopPage } from "./shop-page.js";
import { keys, sessionKeys } from "./storage.js";
import type { StoreData } from "./store-data.js";

const checkTime = 1000;
const remembered = 50;
const codes = /data-discount-code=["']?(?<code>[^"' >]+)/giu;
const has = ({ attachments }: Campaign, type: string) =>
  attachments.some(({ contentType }) => contentType === `application/${type}`);

const customerTriggers = new Set([
  "amount_spent",
  "country_code",
  "customer_tags",
  "incognito_visitor",
  "ordered_products",
  "orders_count",
  "session_time",
  "visit_count",
]);
/** Conditions about a person, which a visitor without consent never meets. */
const isAboutCustomer = (campaign: Campaign) =>
  has(campaign, "productRecommendation") ||
  campaign.triggers.some(({ type }) => customerTriggers.has(type));

/** The search that an agent answers with this campaign. */
const searchOf = ({ manual, source }: Campaign) =>
  source === "ai-agent"
    ? textOf(
        manual?.find(({ operator }) => operator === "aiSalesAgentHelpOnSearch")
          ?.value
      )
        ?.trim()
        .toLowerCase()
    : undefined;

/** Offers and forms first, then campaigns that expect an answer, then products. */
const rankOf = (campaign: Campaign) => {
  if (has(campaign, "discountOffer")) {
    return 0;
  }
  if (has(campaign, "visitorForm")) {
    return 1;
  }
  if (!campaign.noReply) {
    return 2;
  }
  return has(campaign, "productCard") || has(campaign, "productRecommendation")
    ? 3
    : 4;
};

const pick = (campaigns: Campaign[]) =>
  campaigns.toSorted(
    (one, other) => rankOf(one) - rankOf(other) || other.created - one.created
  );

interface Handlers {
  /** The visitor wants to answer. The campaigns become part of the chat. */
  /** The page has the docked chat, whose input takes the answers. */
  isDocked: () => boolean;
  /** Campaigns came or went, which decides whether a hidden launcher returns. */
  onDraw: () => void;
  onReply: () => void;
}

/** Name a product of a recommendation the way that messages do. */
const describeRecommended = (
  { name }: Campaign,
  domain: string,
  product: Fields
): Fields => {
  const picture = textOf(product.featured_image);
  const price = numberOf(product.price);
  const before = numberOf(product.compare_at_price);
  const campaign = encodeURIComponent(name.trim());
  return {
    contentType: "application/productCard",
    extra: {
      compare_at_price: before ? before / 100 : null,
      currency: null,
      price: price ? price / 100 : null,
      product_id: product.id,
      product_link: `https://${domain}/products/${textOf(product.handle) ?? ""}?utm_source=Gorgias&utm_medium=ChatCampaign&utm_campaign=${campaign}`,
      source: "dynamic",
      variant_name: product.title,
    },
    name: product.title,
    size: 0,
    url: picture?.startsWith("//")
      ? `https:${picture}`
      : product.featured_image,
  };
};

/** The form of a campaign makes way for a word of thanks. */
const thank = (campaign: Campaign, html: string): Campaign => ({
  ...campaign,
  attachments: [],
  message: { html, text: html },
});

/** Attachments need an address and a size, and revealed offers carry their code. */
const describeAttachment = (
  source: Fields,
  revealed: ReadonlyMap<string, Fields>
): Fields => {
  switch (source.contentType) {
    case "application/discountOffer": {
      const extra = fieldsOf(source.extra);
      const offer = revealed.get(textOf(extra.discount_offer_id) ?? "");
      return {
        ...source,
        extra: {
          ...extra,
          discount_offer_code: offer?.code,
          discount_offer_type: offer?.type,
          discount_offer_value: offer?.value,
        },
        size: 0,
        url: "https://discount.offer",
      };
    }
    case "application/productRecommendation": {
      return { ...source, size: 0, url: "htts://product.recommendation" };
    }
    case "application/visitorForm": {
      return { ...source, size: 0, url: "https://visitor.form" };
    }
    default: {
      return source;
    }
  }
};

/** Show campaigns of the store beside the closed chat. */
export const createCampaigns = (
  current: () => App,
  store: StoreData,
  database: ConvertDatabase,
  signal: AbortSignal,
  { isDocked, onDraw, onReply }: Handlers
) => {
  let shown: Campaign[] = [];
  let index = 0;
  let node: Element | undefined;
  let enabled = true;
  let checking = false;
  let isReady = false;
  /** Campaigns that the page created before Convert was there. */
  const held: Campaign[] = [];
  let landed = Date.now();
  let address = window.location.href;
  let replied: Campaign[] = [];
  const waiting = new Set<string>();
  /** Campaigns whose products were already asked for on this page. */
  const asked = new Set<string>();
  const revealed = new Map<string, Fields>();
  /** Campaigns that already carry their short links. */
  const linkedIds = new Set<string>();
  const ready = new Map<string, Campaign>();
  const { account, chat, events, features, storage } = current();
  const limits = createLimits(database);
  const rules = createRules(current(), store);

  const seen = () =>
    (storage.get(keys.seenCampaigns) ?? "").split(",").filter(Boolean);
  const markSeen = (campaigns: readonly Campaign[]) => {
    if (campaigns.length === 0) {
      return;
    }
    const ids = new Set([...seen(), ...campaigns.map(({ id }) => id)]);
    storage.set(keys.seenCampaigns, [...ids].slice(-remembered).join(","));
  };
  const active = () =>
    listOf(parseValue(storage.session.get(sessionKeys.campaigns)));
  const forgetActive = () => {
    if (active().length > 0) {
      storage.session.set(sessionKeys.campaigns, null);
    }
  };
  const describe = (campaign: Campaign) =>
    describeCampaign(current(), campaign);

  const senders = new Map<string, Fields>();
  const senderOf = ({ agent, id }: Campaign) => {
    const known = senders.get(id);
    if (known) {
      return known;
    }
    const { agents } = current().availability;
    const chosen =
      agent ?? agents[Math.floor(Math.random() * agents.length)] ?? undefined;
    const sender: Fields = {
      avatarURL: chosen?.avatar ?? null,
      isBot: false,
      name: chosen?.name ?? account.name,
    };
    senders.set(id, sender);
    return sender;
  };

  const noteDiscount = (
    campaign: Campaign | undefined,
    offer: string,
    answer: Fields,
    code: string
  ) => {
    revealed.set(offer, answer);
    if (campaign) {
      const details = { ...describe(campaign), campaign_discount_code: code };
      current().track("discount-code-sent", details);
      current().track("campaign-clicked", details);
    }
  };

  /** The campaign that a docked visitor may still answer. */
  let joined: Campaign | undefined;
  /** Answers to a campaign that is on the page. */
  const answers: Partial<
    Record<"dismiss" | "reply", (campaign: Campaign) => void>
  > = {};
  const drawCard = () => {
    node?.remove();
    node = undefined;
    const campaign = shown[index];
    if (!campaign || chat.isOpen || !enabled) {
      return;
    }
    const app = current();
    const previous =
      shown.length > 1
        ? () => {
            index = (index || shown.length) - 1;
            drawCard();
          }
        : undefined;
    node = drawCampaign({
      agent: agentName(app, senderOf(campaign)),
      app,
      campaign,
      canReply:
        !isDocked() &&
        shown.some(({ noReply }) => !noReply) &&
        (app.offered || !app.account.preferences.campaignsWhenHidden),
      handlers: {
        describe: () => describe(campaign),
        onDiscount: (id, answer, code) =>
          noteDiscount(campaign, id, answer, code),
        onDismiss: () => answers.dismiss?.(campaign),
        onLink: (url) =>
          app.track("campaign-link-clicked", {
            ...describe(campaign),
            campaign_link: url,
            origin: "campaign",
          }),
        onReply: () => answers.reply?.(campaign),
        onThanks(html) {
          markSeen([campaign]);
          Object.assign(campaign, thank(campaign, html));
          drawCard();
        },
      },
      onPrevious: previous,
      picture: describeAuthor(app, senderOf(campaign)).avatar,
    });
    chat.host.root.append(node);
  };
  const draw = () => {
    drawCard();
    onDraw();
  };
  const setShown = (next: Campaign[]) => {
    shown = next;
    index = Math.max(next.length - 1, 0);
    draw();
  };
  const isShown = ({ id }: Campaign) => shown.some((item) => item.id === id);
  const listed = () => {
    const { texts } = current();
    return listCampaigns(current()).filter(
      ({ language }) =>
        language === texts.language ||
        (!language && texts.language === account.primaryLanguage)
    );
  };
  /** Stop the campaigns. The original forgets them only while others are left. */
  const stop = () => {
    enabled = false;
    const known = seen();
    if (listed().some(({ id }) => !known.includes(id))) {
      markSeen(shown);
    }
  };
  /** Give a campaign on the page short links once they are known. */
  const shorten = async (campaign: Campaign) => {
    const linked = await shortenLinks(current(), campaign);
    if (!signal.aborted && isShown(campaign) && linked !== campaign) {
      linkedIds.add(campaign.id);
      shown = shown.map((item) => (item.id === campaign.id ? linked : item));
      draw();
    }
  };
  const trackDisplay = (campaign: Campaign) => {
    current().track(
      "campaign-displayed",
      describeCampaign(current(), campaign, isWithheld(current(), campaign.id))
    );
    for (const { groups } of campaign.message.html.matchAll(codes)) {
      current().track("discount-code-sent", {
        ...describe(campaign),
        campaign_discount_code: groups?.code,
      });
    }
  };
  const display = (campaign: Campaign, isRecommended = false) => {
    trackDisplay(campaign);
    if (!isShown(campaign)) {
      // An agent's campaign makes room for the next one.
      const agent = shown.findIndex(({ source }) => source === "ai-agent");
      setShown([...shown.filter((_, place) => place !== agent), campaign]);
    }
    if (isRecommended || countsLinks(current())) {
      void shorten(campaign);
    }
  };
  const searches = () =>
    listOf(parseValue(storage.session.get(sessionKeys.searches)));
  answers.dismiss = (campaign: Campaign) => {
    markSeen([campaign]);
    const search = searchOf(campaign);
    if (search) {
      storage.session.set(
        sessionKeys.searches,
        JSON.stringify([...new Set([...searches(), search])])
      );
    }
    const rest = shown.filter(({ id }) => id !== campaign.id);
    if (rest.length === 0) {
      enabled = false;
      forgetActive();
      setShown([]);
      events.emit("campaign:closed");
      return;
    }
    // The original counts the oldest of the others once more.
    trackDisplay(rest[0] ?? campaign);
    setShown(rest);
  };
  const join = async (campaigns: readonly Campaign[]) => {
    const app = current();
    const linked = await Promise.all(
      campaigns.map((campaign) =>
        countsLinks(app) && !linkedIds.has(campaign.id)
          ? shortenLinks(app, campaign)
          : campaign
      )
    );
    if (signal.aborted) {
      return;
    }
    replied = linked;
    for (const campaign of linked) {
      app.conversation.showLocal(
        {
          ...campaign.message,
          attachments: campaign.attachments.map((item) =>
            describeAttachment(item, revealed)
          ),
          metadata: { campaigns: campaign.id },
        },
        senderOf(campaign)
      );
    }
    onReply();
  };
  answers.reply = (campaign: Campaign) => {
    const campaigns = shown;
    stop();
    forgetActive();
    setShown([]);
    events.emit("campaign:closed");
    if (isDocked()) {
      joined = campaign;
    } else {
      current().track("campaign-clicked", describe(campaign));
    }
    void join(campaigns);
  };

  /** Fill a campaign with products that Convert recommends for this visitor. */
  const withProducts = async (campaign: Campaign) => {
    const app = current();
    const wanted = campaign.attachments.find(
      ({ contentType }) => contentType === "application/productRecommendation"
    );
    if (!wanted || !app.features.convert()) {
      return campaign;
    }
    if (asked.has(campaign.id)) {
      return;
    }
    asked.add(campaign.id);
    const cart = await store.freshCart();
    if (signal.aborted) {
      return;
    }
    const { product: page } = shopPage();
    let answer: Value;
    try {
      answer = await app.options.convert?.getProductRecommendations?.(
        campaign.id,
        {
          campaign_id: campaign.id,
          cart_products: listOf(cart?.items)
            .map(fieldsOf)
            .map(({ product_id: id, title }) => ({ id, title })),
          current_product: page?.title
            ? { id: page.id, title: page.title, variantId: page.variantId }
            : null,
          scenario: fieldsOf(wanted.extra).scenario,
          visited_products: [
            ...listOf(parseValue(storage.session.get(sessionKeys.products))),
          ],
        }
      );
    } catch {
      return;
    }
    const products = listOf(answer).filter(isFields);
    const [first] = products;
    const { domain, hasCart } = shopPage();
    if (
      !first ||
      (hasCart &&
        !(await store.product(
          `/products/${textOf(first.handle) ?? ""}`,
          numberOf(first.id)
        )))
    ) {
      return;
    }
    const host =
      app.settings.shopDomain ??
      (domain || `${account.shopName}.myshopify.com`);
    return {
      ...campaign,
      attachments: [
        ...campaign.attachments.filter(
          ({ contentType }) =>
            contentType !== "application/productRecommendation" &&
            contentType !== "application/productCard"
        ),
        ...products.map((product) =>
          describeRecommended(campaign, host, product)
        ),
      ],
    };
  };
  const open = async (campaign: Campaign) => {
    const group = isWithheld(current(), campaign.id);
    if (group) {
      current().track("campaign-triggers-met", {
        ...describeCampaign(current(), campaign, group),
      });
      if (group === "hide") {
        markSeen([campaign]);
        return false;
      }
    }
    const complete = await withProducts(campaign);
    if (!complete || signal.aborted || !enabled || chat.isOpen) {
      return false;
    }
    if (campaign.isLight !== undefined) {
      const ids = [...active(), campaign.id];
      storage.session.set(sessionKeys.campaigns, JSON.stringify(ids));
    }
    display(complete, complete !== campaign);
    events.emit("campaign:opened");
    return true;
  };

  /** Convert does not offer a product that the store ran out of. */
  const isInStock = async ({ attachments }: Campaign) => {
    const [first] = readProducts(attachments);
    if (!first || !features.convert() || !shopPage().hasCart) {
      return true;
    }
    const url = textOf(first.url);
    const details = url ? await store.product(url, first.id) : undefined;
    return details?.available === true;
  };
  const passes = async (campaign: Campaign) =>
    (await rules(campaign, landed)) && (await isInStock(campaign));

  const candidates = () => {
    const known = new Set([...seen(), ...shown.map(({ id }) => id)]);
    return listed()
      .filter(({ id }) => !known.has(id))
      .filter(
        (campaign) =>
          shopPage().hasCart || !(needsCart(campaign) || needsProduct(campaign))
      )
      .filter(
        (campaign) => !(features.withdrawn() && isAboutCustomer(campaign))
      );
  };
  const canShow = () =>
    enabled &&
    !chat.isOpen &&
    chat.isVisible &&
    (current().offered || account.preferences.campaignsWhenHidden);
  /** Show the best campaign that is ready, or all of them without Convert. */
  const showReady = async () => {
    const convert = features.convert();
    if (convert && shown.length > 0 && !allowsSeveral()) {
      return;
    }
    const passed: Campaign[] = [];
    for (const campaign of ready.values()) {
      // oxlint-disable-next-line no-await-in-loop -- Each rule may read the store, one request at a time.
      const isDue = await passes(campaign);
      // oxlint-disable-next-line no-await-in-loop -- Each check reads the same database.
      if (isDue && (!convert || (await limits.allows(campaign)))) {
        passed.push(campaign);
      }
    }
    for (const campaign of convert ? pick(passed).slice(0, 1) : passed) {
      ready.delete(campaign.id);
      // oxlint-disable-next-line no-await-in-loop -- Campaigns open in order.
      const opened = await open(campaign);
      if (opened && convert) {
        // oxlint-disable-next-line no-await-in-loop -- The next campaign has to see this display.
        await limits.note(campaign.id);
      }
    }
  };
  /** Hand over campaigns that may show now, each after its delay, the last one first. */
  const prepare = async (
    campaigns: readonly Campaign[],
    use: (campaign: Campaign) => void
  ) => {
    const results = await Promise.all(campaigns.map(passes));
    for (const campaign of campaigns
      .filter((_, place) => results[place])
      .toReversed()) {
      if (campaign.delay > 0) {
        waiting.add(campaign.id);
        later(signal, campaign.delay, () => {
          waiting.delete(campaign.id);
          use(campaign);
        });
      } else {
        use(campaign);
      }
    }
  };
  const check = async () => {
    if (window.location.href !== address) {
      address = window.location.href;
      landed = Date.now();
    }
    if (!canShow() || checking) {
      return;
    }
    checking = true;
    try {
      const due = candidates().filter(
        (campaign) =>
          !onExit(campaign) &&
          !waiting.has(campaign.id) &&
          !ready.has(campaign.id)
      );
      await prepare(due, (campaign) => ready.set(campaign.id, campaign));
      if (canShow() && !signal.aborted) {
        await showReady();
      }
    } finally {
      checking = false;
    }
  };
  const showExit = async () => {
    if (canShow()) {
      await prepare(
        candidates().filter(
          (campaign) => onExit(campaign) && !waiting.has(campaign.id)
        ),
        (campaign) => {
          void open(campaign);
        }
      );
    }
  };

  every(signal, checkTime, () => {
    void check();
  });
  watchExit(
    () => {
      void showExit();
    },
    isMobile(),
    signal
  );
  signal.addEventListener("abort", () => node?.remove(), { once: true });
  onConvert(current().options, signal, () => {
    isReady = true;
    for (const campaign of held.splice(0)) {
      display(campaign);
    }
  });

  return {
    /** Answer the campaign on the page, or close one that expects no answer. */
    accept() {
      const campaign = shown[index];
      if (!campaign) {
        return false;
      }
      answers[campaign.noReply ? "dismiss" : "reply"]?.(campaign);
      return !campaign.noReply;
    },
    /** Show a campaign that the page created, once Convert is there. */
    add(source: Fields) {
      const campaign = readCampaign(source);
      if (!campaign || (features.withdrawn() && isAboutCustomer(campaign))) {
        return;
      }
      const search = searchOf(campaign);
      if (search && searches().includes(search)) {
        return;
      }
      if (isReady) {
        display(campaign);
      } else {
        held.push(campaign);
      }
    },
    /** The open chat covers the campaigns, which stay on the page behind it. */
    cover() {
      stop();
      draw();
    },
    disable() {
      stop();
      draw();
      events.emit("campaign:closed");
    },
    draw,
    /** The offer and the form of a campaign that became part of the conversation. */
    drawMessage(message: StoredMessage) {
      const id = textOf(fieldsOf(message.content.metadata).campaigns);
      const sources = listOf(message.content.attachments).map(fieldsOf);
      const campaign =
        replied.find((item) => item.id === id) ??
        listCampaigns(current()).find((item) => item.id === id);
      if (id === undefined || !campaign || !sources.some(isExtra)) {
        return;
      }
      const place = element("div", { class: "cards" });
      place.append(
        ...drawExtras(sources, {
          app: current(),
          campaign,
          handlers: {
            onDiscount: (offer, answer, code) =>
              noteDiscount(campaign, offer, answer, code),
            onThanks(html) {
              markSeen([campaign]);
              replied = replied.map((item) =>
                item.id === id ? thank(item, html) : item
              );
              message.content = {
                ...message.content,
                attachments: [],
                html,
                text: html,
              };
              place.replaceChildren();
              current().refresh();
            },
          },
        })
      );
      return place;
    },
    enable() {
      enabled = true;
      draw();
    },
    /** Drop campaigns about the customer who took back a permission. */
    forgetCustomer() {
      if (!features.withdrawn()) {
        return;
      }
      const rest = shown.filter((campaign) => !isAboutCustomer(campaign));
      if (rest.length === shown.length) {
        return;
      }
      const left = new Set(rest.map(({ id }) => id));
      const still = active().filter((id) => left.has(textOf(id) ?? ""));
      storage.session.set(
        sessionKeys.campaigns,
        still.length > 0 ? JSON.stringify(still) : null
      );
      setShown(rest);
      if (enabled && rest.length === 0) {
        events.emit("campaign:closed");
      }
    },
    /** Take the campaigns off the page, as the launcher does. */
    hide() {
      enabled = false;
      if (shown.length > 0) {
        markSeen(shown);
        forgetActive();
        setShown([]);
        events.emit("campaign:closed");
      }
    },
    get isShown() {
      return node !== undefined;
    },
    /** Nobody can answer any more. Only the page can start campaigns again. */
    leave() {
      const isWaiting =
        features.convert() ||
        features.sales() ||
        shown.length > 0 ||
        listed().length > 0;
      if (!isReady || !isWaiting) {
        return;
      }
      stop();
      forgetActive();
      draw();
      events.emit("campaign:closed");
    },
    /** What the visitor answers, for the details of a message. */
    get metadata(): Fields {
      return replied.length === 0
        ? {}
        : {
            campaigns: replied.map(({ id }) => id).join(","),
            convertMetadata: {
              campaigns: replied
                .toReversed()
                .map(
                  ({
                    attachments,
                    id,
                    isBare,
                    manual,
                    message,
                    source,
                    variant,
                  }) =>
                    compact({
                      attachments: isBare
                        ? undefined
                        : attachments.map((item) =>
                            describeAttachment(item, revealed)
                          ),
                      id,
                      message_html: message.html,
                      message_text: message.text,
                      source,
                      triggers: manual,
                      variant_id: variant,
                    })
                ),
            },
          };
    },
    noteAnswer() {
      if (joined) {
        current().track("campaign-clicked", describe(joined));
        joined = undefined;
      }
    },
    /** A message that names its campaigns answers them, so later ones do not. */
    onMessage({ content }: StoredMessage) {
      const answered = textOf(fieldsOf(content.metadata).campaigns)?.split(",");
      if (answered) {
        replied = replied.filter(({ id }) => !answered.includes(id));
      }
    },
  };
};
export type Campaigns = ReturnType<typeof createCampaigns>;
