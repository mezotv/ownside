import {
  fieldsOf,
  isPresent,
  isFields,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Account } from "./config.js";
import { counters, services } from "./config.js";
import { errorCode } from "./http.js";
import type { Answer, Http } from "./http.js";
import { createId } from "./identifiers.js";
import { shopPage } from "./shop-page.js";
import { keys } from "./storage.js";
import type { Storage } from "./storage.js";
import type { Texts } from "./texts.js";

const previewLength = 125;
const journeyTime = 60 * 60_000;

/** The original keeps orders for the same time, in the same place. */
const ordersTime = 5 * 60_000;

interface OrdersAnswer {
  error?: string;
  /** The customer has to sign in again. */
  expired?: boolean;
  orders: Fields[];
}
export type Channel = "email" | "sms";

interface Options {
  account: Account;
  http: Http;
  storage: Storage;
  texts: Texts;
}

/** Orders, sign-in codes, help articles and the counters of the self-service pages. */
const verified = (answer: Answer) => {
  const source = fieldsOf(answer.value);
  return {
    customerId: numberOf(source.customerId),
    email: textOf(source.email),
    error: answer.ok ? undefined : errorCode(answer) || "failed",
    status: answer.status,
  };
};

const early = 30;
/** Tokens that expire within half a minute count as expired. */
const soon = () => Math.floor(Date.now() / 1000) + early;
/** Read what a signed token says. Only the service can check its signature. */
const claimsOf = (token: string): Fields => {
  try {
    const [, part = ""] = token.split(".");
    const text = atob(part.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(text, (letter) => letter.codePointAt(0) ?? 0);
    return parseFields(new TextDecoder().decode(bytes)) ?? {};
  } catch {
    return {};
  }
};

const timeOf = ({ processed_at: time }: Fields) =>
  Date.parse(textOf(time) ?? "") || 0;
/** Orders by the time they were placed. The service names each one after its number. */
const inOrder = (orders: Value) => {
  const list = isFields(orders) ? Object.values(orders) : listOf(orders);
  return list
    .map(fieldsOf)
    .toSorted((one, other) => timeOf(other) - timeOf(one));
};

export const createPortal = (options: Options) => {
  const { account, http, storage, texts } = options;
  const json = { "Content-Type": "application/json; charset=utf-8" };
  const address = (path: string, query: Fields = {}) => {
    const onStore = shopPage().isThemed;
    const url = new URL(
      `${onStore ? services.shopProxy : services.config}${path}`,
      window.location.origin
    );
    if (!onStore) {
      url.searchParams.set("shopNameEnc", account.portal.shop);
    }
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(name, String(value));
      }
    }
    return url.href;
  };
  const token = () => storage.get(keys.ordersToken) ?? undefined;
  const identify = () => ({
    accessToken: token(),
    accountId: account.accountId,
  });
  const journey = () => {
    const known = storage.kept(keys.journey);
    if (known) {
      return known;
    }
    const created = createId();
    storage.keep(keys.journey, created, journeyTime);
    return created;
  };

  /** Orders and payments that the service named in the last minutes, by order name. */
  const readKept = () => {
    const kept = fieldsOf(storage.getValue(keys.portal));
    return Date.now() - Date.parse(textOf(kept.updatedAt) ?? "") < ordersTime
      ? { orders: kept.orders, payments: fieldsOf(kept.ordersTransactions) }
      : undefined;
  };
  const writeKept = (change: Fields) =>
    storage.setValue(keys.portal, {
      ...fieldsOf(storage.getValue(keys.portal)),
      ...change,
      updatedAt: new Date().toISOString(),
    });
  let signedIn = Boolean(token()) && Boolean(storage.get(keys.customerEmail));

  return {
    /** Count a step of an automated answer. */
    count(eventType: string, executionId: string, extra: Fields = {}) {
      void http.send({
        body: {
          channel: "chat",
          chatApplicationId: account.id,
          eventType,
          executionId,
          userJourneyId: journey(),
          ...extra,
        },
        headers: json,
        method: "POST",
        url: counters,
      });
    },
    get customerEmail() {
      return storage.get(keys.customerEmail) ?? undefined;
    },
    get customerId() {
      return storage.get(keys.customerId) ?? undefined;
    },
    deepLink: async (order: Fields) => {
      const answer = await http.send({
        body: {
          accountId: account.accountId,
          channel: "chat",
          customerEmail: order.email,
          order: {
            id: order.id,
            name: order.name,
            orderNumber: order.order_number,
          },
          shopName: account.shopName,
        },
        headers: json,
        method: "POST",
        url: address("/ssp/flows/loop-returns/generate-deep-link", identify()),
      });
      return answer.ok ? textOf(fieldsOf(answer.value).url) : undefined;
    },
    async findArticle(query: string, conversationId: string) {
      const answer = await http.send({
        body: {
          conversationId,
          helpCenterId: account.article.helpCenterId,
          language: texts.language,
          query,
        },
        headers: json,
        method: "POST",
        url: `${services.config}/ssp/article-recommendation/search`,
      });
      const [found] = listOf(fieldsOf(answer.value).articles).map(fieldsOf);
      if (!answer.ok || !found) {
        return;
      }
      const preview = textOf(found.preview) ?? "";
      return {
        type: "article-recommendation",
        ...found,
        preview:
          preview.length > previewLength
            ? `${[...preview].slice(0, previewLength).join("").trim()}...`
            : preview,
        text: `${textOf(found.title) ?? ""} ${textOf(found.embeddedUrl) ?? ""}`,
      };
    },
    forgetOrders: () => writeKept({ orders: {} }),
    journey,
    /** Orders of the customer. A recent answer is used again. */
    async orders(): Promise<OrdersAnswer> {
      const known = inOrder(readKept()?.orders);
      if (known.length > 0) {
        return { orders: known };
      }
      const answer = await http.send({
        url: address("/ssp/orders", identify()),
      });
      if (!answer.ok) {
        return {
          error: errorCode(answer) || "failed",
          expired: answer.status === 401 || answer.status === 403,
          orders: [],
        };
      }
      const source = fieldsOf(answer.value);
      const customer = fieldsOf(source.customer);
      signedIn = true;
      writeKept({ orders: source.orders });
      const details = [
        [keys.customerEmail, customer.email],
        [keys.customerId, customer.id],
        [keys.customerName, customer.first_name],
      ] as const;
      for (const [name, value] of details) {
        if (isPresent(value)) {
          storage.set(name, String(value));
        }
      }
      return { orders: inOrder(source.orders) };
    },
    /** The card or service that paid an order. */
    async payments(order: Fields) {
      const name = textOf(order.name) ?? "";
      const known = readKept()?.payments[name];
      if (known) {
        return listOf(known).map(fieldsOf);
      }
      const answer = await http.send({
        url: address(`/ssp/orders/${order.id}/transactions`, identify()),
      });
      const { transactions } = fieldsOf(answer.value);
      if (answer.ok) {
        writeKept({
          ordersTransactions: {
            ...fieldsOf(
              fieldsOf(storage.getValue(keys.portal)).ordersTransactions
            ),
            [name]: transactions,
          },
        });
      }
      return listOf(transactions).map(fieldsOf);
    },
    reportArticle(
      eventType: string,
      article: Fields,
      query: string,
      conversationId: string
    ) {
      void http.send({
        body: {
          accountId: account.accountId,
          articleId: article.id,
          articleUrl: article.url,
          chatId: account.id,
          conversationId,
          eventType,
          helpCenterId: account.article.helpCenterId,
          locale: article.locale,
          ...(textOf(article.lookUpChannel) && {
            lookUpChannel: article.lookUpChannel,
          }),
          query,
          shopName: account.shopName,
          shopType: account.shopType,
          slug: article.slug,
          title: article.title,
        },
        headers: json,
        method: "POST",
        url: `${services.config}/ssp/article-recommendation/event`,
      });
    },
    /** Send a sign-in code to an address or phone. */
    sendCode(channel: Channel, to: string) {
      return http.send({
        body: {
          accountId: account.accountId,
          channel,
          language: texts.language,
          shopName: account.shopName,
          shopType: account.shopType,
          themeColor: account.decoration.mainColor,
          to,
        },
        headers: json,
        method: "POST",
        url: `${services.config}/ssp/identity-verification/otp/challenge`,
      });
    },
    signOut() {
      writeKept({ orders: {} });
      storage.remove(keys.ordersToken);
      signedIn = false;
      storage.remove(keys.customerEmail);
      storage.remove(keys.customerId);
      storage.remove(keys.customerName);
    },
    get signedIn() {
      return signedIn;
    },
    /** A signed-in customer of a Shopify store needs no code. */
    async storeIdentity() {
      const known = storage.get(keys.shopSession);
      const claims = known ? claimsOf(known) : undefined;
      const customer = shopPage().customerId;
      const isOther =
        customer !== undefined && customer !== numberOf(claims?.customerId);
      if (known && (numberOf(claims?.exp) ?? 0) > soon() && !isOther) {
        return { token: known };
      }
      const [base] = address(
        "/ssp/identity-verification/shopify-session"
      ).split("?");
      const answer = await http.send({ url: base ?? "" });
      const session = textOf(fieldsOf(answer.value).idToken);
      if (answer.status !== 200 || !session) {
        return;
      }
      const { customerId } = claimsOf(session);
      const details =
        account.shopType === "shopify" && account.accountId
          ? await http.send({
              url: address("/ssp/identity-verification/shopify-customer-id", {
                accountId: account.accountId,
                idToken: session,
                shop: account.shopName,
              }),
            })
          : undefined;
      const email = details?.ok
        ? textOf(fieldsOf(fieldsOf(details.value).customer).email)
        : undefined;
      if (isPresent(customerId)) {
        storage.set(keys.customerId, String(customerId));
      }
      if (email) {
        storage.set(keys.customerEmail, email);
      }
      storage.set(keys.shopSession, session);
      return { email, token: session };
    },
    /** Token that proves the signed-in customer to a flow. */
    get token() {
      return token();
    },
    /** Get fresh carrier details for one shipment. */
    async track(order: Fields, fulfillment: Fields) {
      const answer = await http.send({
        body: {
          customerId: storage.get(keys.customerId) ?? undefined,
          email: storage.get(keys.customerEmail) ?? undefined,
          fulfillmentId: fulfillment.id,
          order,
        },
        headers: json,
        method: "POST",
        url: address("/ssp/flows/track-order", identify()),
      });
      return answer.ok ? fieldsOf(answer.value) : undefined;
    },
    async verifyCode(channel: Channel, to: string, verificationCode: string) {
      const answer = await http.send({
        method: "POST",
        retry: false,
        url: address("/ssp/login/verify-code", {
          accountId: account.accountId,
          channel,
          to,
          verificationCode,
        }),
      });
      const source = fieldsOf(answer.value);
      const accessToken = textOf(source.accessToken);
      if (answer.ok && accessToken) {
        storage.set(keys.ordersToken, accessToken);
      }
      return { ...verified(answer), token: accessToken };
    },
    async verifyIdentity(channel: Channel, to: string, code: string) {
      const answer = await http.send({
        body: { accountId: account.accountId, channel, code, to },
        headers: json,
        method: "POST",
        retry: false,
        url: `${services.config}/ssp/identity-verification/otp/validate`,
      });
      return {
        ...verified(answer),
        token: textOf(fieldsOf(answer.value).idToken),
      };
    },
  };
};

export type Portal = ReturnType<typeof createPortal>;
