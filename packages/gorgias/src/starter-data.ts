import {
  compact,
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { App } from "./app.js";
import type { Account } from "./config.js";
import { isMobile } from "./features.js";
import { drawnTime } from "./offers.js";
import { canonicalPath, pageContext } from "./shop-page.js";
import { keys } from "./storage.js";
import type { StoreData } from "./store-data.js";

const hour = 60 * 60_000;
const validTime = 5 * 60_000;
const impressionTime = 2 * hour;

export interface Starter {
  id: string;
  text: string;
  answer?: string;
  cohort?: string;
}
interface Answer {
  starters: Starter[];
  time: number;
}
/** Page code asks for the questions that this script loaded already. */
const recentAnswers = new WeakMap<Account, Map<string, Answer>>();

interface StarterRequest {
  apiUrl?: string | undefined;
  appIdentifier?: string;
  parameters?: Fields;
}

const wordsIn = (value: Fields[]) =>
  value
    .map((source): Starter | undefined => {
      const { cohort, id, text } = source;
      const name = textOf(id);
      const words = textOf(text);
      return name !== undefined && words !== undefined
        ? {
            ...source,
            id: name,
            text: words,
            ...(textOf(cohort) && { cohort: textOf(cohort) ?? "" }),
          }
        : undefined;
    })
    .filter(isPresent);

/** Get the suggested questions for a page. Answers stay valid for five minutes. */
export const fetchStarters = async (
  { account, http, storage }: App,
  { apiUrl, appIdentifier, parameters = {} }: StarterRequest
) => {
  const domain = textOf(parameters.websiteDomain);
  if (!apiUrl || !appIdentifier || domain === undefined) {
    throw new Error("Invalid conversation starters params");
  }
  let cohort: string | undefined;
  if (account.flag("conversation-starters-a-b-test")) {
    cohort =
      storage.get(keys.startersCohort) ??
      (Math.random() < 0.5 ? "default" : "ucb1");
    storage.set(keys.startersCohort, cohort);
  }
  const url = new URL(
    `${apiUrl}/conversation-starters/${encodeURIComponent(appIdentifier)}/conversation-starters.json`
  );
  url.search = new URLSearchParams({
    locale: (textOf(parameters.locale) || "en-US").slice(0, 2).toLowerCase(),
    website_domain: domain,
    ...(cohort === "ucb1" && { cohort }),
    ...(textOf(parameters.requestedLocale) && {
      requested_locale: textOf(parameters.requestedLocale) ?? "",
    }),
    ...(textOf(parameters.page) && { page: textOf(parameters.page) ?? "" }),
  }).toString();
  const answers = recentAnswers.get(account) ?? new Map<string, Answer>();
  recentAnswers.set(account, answers);
  const recent = answers.get(url.href);
  if (recent && Date.now() - recent.time < validTime) {
    return recent.starters;
  }
  const answer = await http.send({ url: url.href });
  if (!answer.ok || !Array.isArray(answer.value)) {
    throw new Error("Invalid conversation starters response");
  }
  const starters = wordsIn(listOf(answer.value).map(fieldsOf));
  answers.set(url.href, { starters, time: Date.now() });
  return starters;
};

/** Describe where a suggested question came from. */
export const starterMetadata = async (
  app: App,
  store: StoreData,
  details: Fields,
  productUrl?: string
): Promise<Fields> => {
  const product =
    productUrl && /\/products\//u.test(productUrl) && store.isStorefront
      ? await store.product(productUrl)
      : undefined;
  return compact({
    ...details,
    canonicalPathname: canonicalPath(),
    guestId: app.identity.guestId(),
    locale: app.texts.language,
    pageContext: pageContext(),
    productReference:
      product &&
      compact({
        featureImageUrl: product.featured_image,
        id: product.id,
        title: product.title,
        url: textOf(product.url) ?? productUrl,
        variantId: fieldsOf(listOf(product.variants)[0]).id,
      }),
    sessionId: app.identity.sessionId(),
  });
};

const two = (value: number) => String(value).padStart(2, "0");

/** Tell the page which questions a visitor saw, once in two hours. */
export const trackStarters = (
  app: App,
  starters: readonly Fields[],
  location: string
) => {
  const { account, events, features, identity, portal, session, storage } = app;
  if (
    !account.flag("linear.task_AIEXP-8188.track-spq-impressionclick-events") ||
    !features.sales() ||
    starters.some(({ cohort }) => cohort !== "ucb1")
  ) {
    return;
  }
  const ids = starters.map(({ id }) => String(id));
  const now = new Date();
  const hourName = [
    now.getFullYear(),
    two(now.getMonth() + 1),
    two(now.getDate()),
    two(now.getHours()),
  ].join("-");
  const name = [
    "conversation-starters-displayed",
    identity.guestId(),
    location,
    hourName,
    ids.toSorted().join(","),
  ].join(":");
  const seen = Object.fromEntries(
    Object.entries(fieldsOf(storage.getValue(keys.startersSeen))).filter(
      ([, time]) => Date.now() - (numberOf(time) ?? 0) < impressionTime
    )
  );
  if (name in seen) {
    return;
  }
  storage.setValue(keys.startersSeen, { ...seen, [name]: Date.now() });
  events.emit(
    "event:sent",
    compact({
      conversation_id: session.conversation || undefined,
      conversation_starter_ids: ids,
      customer_id: portal.customerId,
      device: isMobile() ? "mobile" : "desktop",
      display_location: location,
      event: "conversation-starters-displayed",
      guest_id: identity.guestId(),
      locale: app.texts.language,
      pathname: window.location.pathname,
      session_id: identity.sessionId(),
      url: window.location.href,
    })
  );
};

/** Questions for the page that the visitor is on. */
export const loadStarters = (app: App, page = window.location.pathname) =>
  fetchStarters(app, {
    apiUrl: app.account.startersUrl,
    appIdentifier: app.account.appKey || String(app.account.id),
    parameters: {
      locale: app.texts.language,
      page,
      websiteDomain: window.location.host,
    },
  });

/** Where every suggestion beside the launcher says that it comes from. */
export const beside = "floating-chat-button";

/** What a question that the visitor picked says about itself. */
export const pickedMetadata = (
  app: App,
  store: StoreData,
  { answer, cohort, id }: Starter,
  location = beside,
  productUrl = window.location.href
) =>
  starterMetadata(
    app,
    store,
    {
      conversationStarterAnswer: answer,
      conversationStarterCohort: cohort,
      conversationStarterId: id,
      conversationStarterLocation: location,
      conversationStartersTimeoutMs: drawnTime(app),
    },
    productUrl
  );
