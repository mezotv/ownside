import { every } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createFindifyAnalytics } from "./findify-analytics.js";
import { random } from "./hashes.js";
import type { Runtime } from "./runtime.js";

const searchDelay = 20;
export interface FindifyEvent {
  event: string;
  properties: Fields;
}
interface FindifyClient {
  sendEvent: (event: string, properties: Fields) => void;
}
interface FindifyWindow extends Window {
  FindifyAnalytics?: (settings: {
    key: string;
  }) => FindifyClient | Promise<FindifyClient>;
  findifyCreateFeature?: (
    element: Element | string,
    options: { type: "autocomplete" | "search" }
  ) => void;
}

/** What the account set up for Findify's search, if it is on. */
export const readFindify = ({ data, storage }: Runtime) => {
  const { apiKey, enabled, enabledInCookie, scriptUrl } =
    parseFields(textOf(data.sectionConfig?.FINDIFY) ?? "") ?? {};
  const isOn =
    enabled ||
    (enabledInCookie && storage.read("_dy_findify_enabled") === "true");
  return isOn && apiKey && scriptUrl
    ? { key: String(apiKey), script: `//${String(scriptUrl)}` }
    : undefined;
};

const lineItems = (cart: Value) =>
  listOf(cart).map((entry) => {
    const { itemPrice, productId, quantity } = fieldsOf(entry);
    return { item_id: productId, quantity, unit_price: itemPrice };
  });
const pageView = ({ ctx, url }: Fields): FindifyEvent => {
  const properties: Fields = {
    height: window.innerHeight,
    url,
    width: window.innerWidth,
  };
  if (document.referrer) {
    properties.ref = document.referrer;
  }
  const { data, type } = parseFields(textOf(ctx) ?? "") ?? {};
  if (type === "PRODUCT") {
    [properties.item_id] = listOf(data);
  }
  return { event: "view-page", properties };
};
/** Write an event of Dynamic Yield as Findify expects it. */
export const toFindify = (name: string, given: Value): FindifyEvent | null => {
  if (!isFields(given)) {
    return null;
  }
  if (name === "UIA") {
    return pageView(given);
  }
  const { cart, currency, dyType, uniqueTransactionId, value } = given;
  switch (dyType) {
    case "purchase-v1": {
      return {
        event: "purchase",
        properties: {
          currency: currency || "USD",
          line_items: lineItems(cart),
          order_id: uniqueTransactionId || String(random()),
          revenue: value,
        },
      };
    }
    case "add-to-cart-v1":
    case "remove-from-cart-v1":
    case "sync-cart-v1": {
      return {
        event: "update-cart",
        properties: { line_items: lineItems(cart) },
      };
    }
    default: {
      return null;
    }
  }
};

/** Pass events on to Findify's own script and let it draw its search. */
export const createFindify = (runtime: Runtime) => {
  const { consent, hooks, signal } = runtime;
  const page: FindifyWindow = window;
  const ownAnalytics = createFindifyAnalytics(signal);

  const waitFor = <Name extends "FindifyAnalytics" | "findifyCreateFeature">(
    name: Name
  ) => {
    const { promise, resolve } =
      Promise.withResolvers<NonNullable<FindifyWindow[Name]>>();
    const found = page[name];
    if (found) {
      resolve(found);
    } else {
      const stop = every(signal, searchDelay, () => {
        const later = page[name];
        if (later) {
          stop();
          resolve(later);
        }
      });
    }
    return promise;
  };
  const reportFindifyEvent = async ({ event, properties }: FindifyEvent) => {
    if (signal.aborted) {
      return;
    }
    try {
      const analytics =
        page.FindifyAnalytics ||
        (hooks.onFindifyScript
          ? await waitFor("FindifyAnalytics")
          : ownAnalytics);
      if (signal.aborted) {
        return;
      }
      const client = await analytics({ key: readFindify(runtime)?.key ?? "" });
      if (!signal.aborted) {
        client.sendEvent(event, properties);
      }
    } catch (error) {
      hooks.onError?.("Findify", String(error));
    }
  };
  const render =
    (type: "autocomplete" | "search") => async (target: Element | string) => {
      const create = await waitFor("findifyCreateFeature");
      if (!signal.aborted) {
        create(target, { type });
      }
    };

  return {
    convertAndReport(name: string, props: Value) {
      const event = toFindify(name, props);
      if (event) {
        consent.whenAllowed(() => {
          void reportFindifyEvent(event);
        });
      }
    },
    start() {
      const script = readFindify(runtime)?.script;
      if (script) {
        hooks.onFindifyScript?.(script);
      }
    },
    /** `DYO.Findify` */
    tools: {
      dyEventToFindify: toFindify,
      isFindifyEnabled: () => Boolean(readFindify(runtime)),
      renderAutoComplete: render("autocomplete"),
      renderSearch: render("search"),
      reportFindifyEvent,
    },
  };
};
export type Findify = ReturnType<typeof createFindify>;
