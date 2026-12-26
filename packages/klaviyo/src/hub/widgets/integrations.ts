import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { buildCarousel } from "../carousel.js";
import type { Hub, PageContext } from "../context.js";
import type { TextName } from "../english.js";
import type { IconName } from "../icons.js";
import { live } from "../live.js";
import { colorsOf, radiiOf, shades, write } from "../look.js";
import { noteView } from "../pages/blocks.js";
import { buildPlanCard, inOrder } from "../pages/plans.js";
import { buildOrderCard } from "../pages/purchases.js";
import { buildLoyaltyCard } from "../pages/rewards.js";
import { bone, box, card, emptyNote, heading } from "../parts.js";
import { Query } from "../queries.js";
import { fillElements } from "./elements.js";
import { fillForPerson } from "./person.js";

type Key = "loyalty" | "orderTracking" | "subscriptions";
interface Kind {
  key: Key;
  /** The name in reports. */
  name: string;
  tag: string;
  /** The name at the service. */
  type: string;
}
const kinds: Kind[] = [
  {
    key: "orderTracking",
    name: "Order Tracking",
    tag: "klaviyo-order-tracking-block",
    type: "order_tracking",
  },
  {
    key: "loyalty",
    name: "Loyalty",
    tag: "klaviyo-loyalty-block",
    type: "loyalty",
  },
  {
    key: "subscriptions",
    name: "Subscriptions",
    tag: "klaviyo-subscriptions-block",
    type: "subscriptions",
  },
];
const place = "For You page";
const usualWidth = 1100;
const usualPadding = 24;

/** Fonts that every browser has. Their weight stays the one of the hub. */
const usualFonts = new Set(
  [
    'Arial, "Helvetica Neue", Helvetica, sans-serif',
    '"Arial Black", "Arial Bold", Gadget, sans-serif',
    '"Century Gothic", CenturyGothic, AppleGothic, sans-serif',
    '"Comic Sans MS", "Comic Sans", cursive',
    'Courier, "Lucida Sans Typewriter", "Lucida Typewriter", monospace',
    '"Courier New", Courier, "Lucida Sans Typewriter", "Lucida Typewriter", monospace',
    'Georgia, Times, "Times New Roman", serif',
    "Geneva, Tahoma, Verdana, sans-serif",
    "Helvetica, Arial, sans-serif",
    '"Hiragino Sans", "Hiragino Kaku Gothic ProN", Meiryo, "Yu Gothic", "Noto Sans JP", sans-serif',
    'Lucida, "Lucida Grande", "Lucida Sans Unicode", "Lucida Sans", Geneva, Verdana, sans-serif',
    '"Lucida Grande", "Lucida Sans Unicode", "Lucida Sans", Geneva, Verdana, sans-serif',
    '"Lucida Sans", "Lucida Sans Unicode", Geneva, Verdana, sans-serif',
    "serif",
    'New York, TimesNewRoman, "Times New Roman", Times, Baskerville, Georgia, serif',
    'Palatino, "Palatino Linotype", "Palatino LT STD", "Book Antiqua", Georgia, serif',
    '"Palatino Linotype", "Palatino LT STD", "Book Antiqua", Georgia, serif',
    "Tahoma, Verdana, Segoe, sans-serif",
    'TimesNewRoman, "Times New Roman", Times, Baskerville, Georgia, serif',
    '"Trebuchet MS", "Lucida Grande", "Lucida Sans Unicode", "Lucida Sans", Tahoma, sans-serif',
    "Verdana, Geneva, sans-serif",
  ].map((font) => font.toLowerCase())
);

const readFont = (family: Value, weight: Value, usual: number) => {
  const name = textOf(family);
  if (!name || name === "inherit") {
    return {};
  }
  return {
    family: name,
    weight: usualFonts.has(name.toLowerCase()) ? undefined : (weight ?? usual),
  };
};

/** How round the parts are. Everything in these blocks has nearly the same corners. */
const cornersOf = (corner: Value) => {
  const { "thumbnail-border-radius": picture, ...all } = radiiOf(corner);
  const sizes = new Map<Value, (name: string) => number>([
    [
      "curved",
      (name) => {
        if (/^(?:card|tabs|toast)/u.test(name)) {
          return 12;
        }
        return /^(?:chip|progress)/u.test(name) ? 4 : 8;
      },
    ],
    ["square", () => 2],
  ]);
  const size = sizes.get(corner) ?? (() => 32);
  return {
    ...Object.fromEntries(
      Object.keys(all).map((name) => [name, `${size(name)}px`])
    ),
    "thumbnail-border-radius": picture,
  };
};

const writeLook = (selector: string, config: Fields) => {
  const colors = fieldsOf(config.colors);
  const fonts = fieldsOf(config.fonts);
  const background = colors.cardBackground || "#FFFFFF";
  const headingFont = readFont(fonts.heading, fonts.headingFontWeight, 700);
  const textFont = readFont(fonts.paragraph, fonts.paragraphFontWeight, 400);
  const corner = config.shape ?? "rounded";
  const size = (name: string, usual: number) =>
    `${numberOf(config[name]) ?? usual}px`;
  const force = (part: string, styles: (string | undefined)[]) =>
    `${selector} ${part}{${styles.filter(isText).join(";")}}`;
  return [
    `${selector}{box-sizing:border-box;width:100%;max-width:${size("maxSectionWidth", usualWidth)};padding:${size("paddingVertical", usualPadding)} ${size("paddingHorizontal", usualPadding)}}`,
    write(`${selector},${selector} .kl-hub-surface-content`, {
      ...cornersOf(corner),
      ...colorsOf(
        colors.cardParagraph || "#000000",
        colors.cardHeader || "#000000"
      ),
      ...shades(background),
      "background-content": background,
      "font-family": textFont.family,
      "font-weight-heading": headingFont.weight,
      "font-weight-normal": textFont.weight,
      "heading-font-family": headingFont.family,
    }),
    // The colors of the merchant win over the grey of less important lines.
    force(".kl-hub-heading", [
      "color:var(--atlas-heading-text-primary)!important",
      headingFont.weight === undefined
        ? undefined
        : "font-weight:var(--atlas-font-weight-heading)!important",
    ]),
    force(".kl-hub-p", [
      "color:var(--atlas-text-primary)!important",
      textFont.weight === undefined
        ? undefined
        : "font-weight:var(--atlas-font-weight-normal)!important",
    ]),
    corner === "rounded" ? force(".k-pad", ["padding:16px"]) : "",
  ].join("\n");
};

/** The hub as the cards see it: from the page around it, everything opens the hub. */
const contextFor = (hub: Hub, signal: AbortSignal): PageContext => {
  const { events, reporter } = hub;
  const open = (path: string) => {
    events.send({ path, type: "navigation" });
    reporter.countCall("open");
  };
  const outside: Hub = Object.create(hub, {
    back: { value: () => open("/") },
    detour: { value: open },
    go: { value: open },
    replace: { value: open },
  });
  return {
    data: {},
    hub: outside,
    live: (queries, draw) => live(signal, queries, draw),
    parts: [],
    path: "/",
    setTitle: () => {
      // The page keeps its own title.
    },
    signal,
  };
};

const cardBones = () => {
  const node = box(
    "k-order",
    card([
      box(
        "k-pad",
        box("k-stack k-gap-8", bone(24, "60%"), bone(20, "80%"), bone(48))
      ),
    ])
  );
  node.setAttribute("aria-hidden", "true");
  return node;
};

/** A row of cards with its title. */
const drawRow = (
  { hub, signal }: PageContext,
  title: TextName,
  cards: Child[] | undefined,
  { icon, text }: { icon: IconName; text: TextName }
) => {
  const { say } = hub;
  const name = heading(4, say(title));
  if (!cards || cards.length === 0) {
    return box(
      "k-stack k-gap-16",
      box("k-section-bar", name),
      cards ? emptyNote(icon, say(text)) : cardBones()
    );
  }
  const { controls, track } = buildCarousel(say, signal, cards);
  return box(
    "k-stack k-gap-16 k-slider",
    box("k-section-bar", name, controls),
    track
  );
};

const intervals = new Set<Value>(["day", "month", "week"]);
const isWhole = (plan: Fields) =>
  Boolean(plan.subscriptionId && plan.status && plan.nextBillingDate) &&
  listOf(plan.subscriptionLines).length > 0 &&
  intervals.has(plan.billingPolicyInterval);

/** Draws one integration from its data. Without data it is still loading. */
const drawers: Record<
  Key,
  (context: PageContext, data: Fields | undefined) => Child
> = {
  loyalty: (context, data) => {
    const { loyalty } = context.hub;
    const isLoading = !data || (loyalty.isLoading && !loyalty.customer);
    if (!isLoading && !loyalty.customer?.isMember) {
      return;
    }
    return card([
      box(
        "k-pad",
        isLoading
          ? box("k-stack k-gap-8 k-narrow", bone(24, "75%"), bone(20))
          : buildLoyaltyCard(context)
      ),
    ]);
  },
  orderTracking: (context, data) =>
    drawRow(
      context,
      "customerHub.orders.recent",
      data &&
        listOf(data.orders)
          .map(fieldsOf)
          .map((order) => buildOrderCard(context, order, place, "k-order")),
      { icon: "box", text: "customerHub.orders.empty" }
    ),
  subscriptions: (context, data) =>
    drawRow(
      context,
      "customerHub.subscriptions.mySubscriptions",
      data &&
        listOf(fieldsOf(data.subscriptionInfo).subscriptions)
          .map(fieldsOf)
          .filter(isWhole)
          .toSorted(inOrder)
          .map((plan) =>
            buildPlanCard(context.hub, plan, { className: "k-order", place })
          ),
      { icon: "refresh", text: "customerHub.subscriptions.empty" }
    ),
};

const draw = (
  hub: Hub,
  signal: AbortSignal,
  { key, name, type }: Kind,
  allowed: Query
) => {
  const { client, loyalty, reporter, session, settings, store } = hub;
  const config = fieldsOf(settings.section("embeddedIntegrations")[key]);
  const isMember = session.standing === "member";
  const isWaiting = isMember && session.isOver;
  const data = new Query(async () => {
    if (allowed.status === "loading") {
      await allowed.refresh();
    }
    return !isWaiting && fieldsOf(allowed.data).enabled === true
      ? client.askAsMember(`embedded-${type.replace("_", "-")}`)
      : undefined;
  });
  if (allowed.status === "loading") {
    void allowed.refresh();
  }
  if (isMember) {
    void store.get("profile").load();
  }
  if (
    !isMember ||
    Object.keys(config).length === 0 ||
    config.visibility === "HIDE_ALL" ||
    (key === "loyalty" && settings.isChatOnly(session.standing))
  ) {
    return;
  }
  const sources = [
    allowed,
    data,
    ...(key === "loyalty" ? loyalty.queries : []),
  ];
  return live(signal, sources, (own) => {
    if (fieldsOf(allowed.data).enabled !== true) {
      return [];
    }
    const isLoading = isWaiting || data.status === "loading";
    const content = drawers[key](
      contextFor(hub, own),
      isLoading ? undefined : fieldsOf(data.data)
    );
    if (!content) {
      return [];
    }
    const selector = `[data-kl-integration="${key}"]`;
    const node = box(
      "k-reset k-embedded",
      element("style", {}, writeLook(selector, config)),
      content
    );
    node.dataset.klIntegration = key;
    const details = { "Embedded Integration": name };
    noteView(
      { reporter, signal: own },
      node,
      "Customer Hub Viewed Embedded Integration",
      details
    );
    node.addEventListener("click", () =>
      reporter.track("Customer Hub Clicked Embedded Integration", details)
    );
    return [node];
  });
};

/** Orders, rewards and subscriptions that stand in the pages of the store. */
export const startIntegrations = (hub: Hub) => {
  const { account, client, session, signal } = hub;
  const tried = new Set<string | undefined>();
  /** Get a session for the customer whom the store knows, once for each old one. */
  const logIn = () => {
    const { token } = session;
    if (
      !account.canUseStore ||
      account.isLeaving ||
      (token && !session.isEnding) ||
      tried.has(token)
    ) {
      return;
    }
    tried.add(token);
    void account.signInAtStore("embedded_integration_auto_login", false);
  };
  for (const kind of kinds) {
    const allowed = new Query(() =>
      client.ask(`embedded-integrations/${client.account}`, {
        search: { integration_type: kind.type },
        service: "public",
      })
    );
    fillElements(signal, kind.tag, [], (node, own) => {
      fillForPerson(hub, node, own, (current) =>
        draw(hub, current, kind, allowed)
      );
      logIn();
    });
  }
};
