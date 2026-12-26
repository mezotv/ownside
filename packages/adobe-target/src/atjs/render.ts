import type { Fields, Value } from "@ownside/core/values";

import type { RunAction } from "./actions.js";
import {
  isEmpty,
  isFilled,
  isHolder,
  isNode,
  listIn,
  present,
} from "./checks.js";
import type { Hiding } from "./hiding.js";
import type { Log } from "./log.js";
import type { FollowMetrics } from "./metrics.js";
import type { Notifications } from "./notifications.js";
import { actionsOf } from "./options.js";
import { itemsIn } from "./response.js";
import { select, whenPresent } from "./select.js";
import type { Config } from "./settings.js";
import type { Shown } from "./shown.js";
import type {
  DeliveryResponse,
  OfferAction,
  OfferItem,
  OfferOption,
  Selection,
} from "./types.js";

const keyName = "at-action-key";

interface FailedAction extends OfferAction {
  error?: boolean;
}
interface RenderData {
  /** The changes of each option that failed. */
  errors?: FailedAction[][];
  eventTokens?: string[];
  responseTokens?: Fields[];
}
/** What became of the page load, one mbox, one view or the metrics. */
export interface RenderResult {
  data?: RenderData;
  mbox?: string | undefined;
  pageLoad?: boolean;
  prefetchMetrics?: boolean;
  status: "error" | "success";
  view?: string | undefined;
}
interface Tools {
  follow: FollowMetrics;
  hiding: Hiding;
  log: Log;
  notifications: Notifications;
  runAction: RunAction;
  settings: () => Config;
  shown: Shown;
  signal: AbortSignal;
}

/** Put plain content into the chosen element, and let clicks count there. */
export const placeOffers = (
  response: DeliveryResponse,
  selector: Selection
): DeliveryResponse => {
  const placeOption = (option: OfferOption): OfferOption =>
    option.type === "html"
      ? {
          ...option,
          // SAFETY: Options of the type "html" hold text instead of changes.
          content: [
            { content: option.content as Value, selector, type: "setHtml" },
          ],
          type: "actions",
        }
      : option;
  const place = (item: OfferItem): OfferItem => ({
    ...item,
    ...(item.options && { options: item.options.map(placeOption) }),
  });
  const placeMbox = (mbox: OfferItem): OfferItem => ({
    ...place(mbox),
    ...(mbox.metrics && {
      metrics: mbox.metrics.map((metric) => ({
        ...metric,
        name: mbox.name,
        selector: metric.selector || selector,
      })),
    }),
  });
  const { execute, prefetch } = response;
  return {
    ...response,
    ...(execute && {
      execute: {
        ...execute,
        ...(execute.mboxes && { mboxes: execute.mboxes.map(placeMbox) }),
        ...(execute.pageLoad && { pageLoad: place(execute.pageLoad) }),
      },
    }),
    ...(prefetch && {
      prefetch: {
        ...prefetch,
        ...(prefetch.mboxes && { mboxes: prefetch.mboxes.map(placeMbox) }),
      },
    }),
  };
};

const cssSelectors = (item: OfferItem) =>
  listIn(item.options)
    .flatMap(actionsOf)
    .map(({ cssSelector }) => cssSelector);
const failed = ({ status }: RenderResult) => status === "error";

/** Offers that already show stay, unless the visitor returns to them. */
const isDue = ({ key, page, selector, type }: OfferAction) => {
  if (!isFilled(key)) {
    return true;
  }
  if (type === "customCode") {
    return page === true;
  }
  const [first] = select(selector ?? "");
  return first?.getAttribute(keyName) !== key || !page;
};

const summarize = (
  { errors, eventTokens, responseTokens }: Required<RenderData>,
  subject: Partial<RenderResult>
): RenderResult => {
  const data = {
    ...(errors.length > 0 && { errors }),
    ...(eventTokens.length > 0 && { eventTokens }),
    ...(responseTokens.length > 0 && { responseTokens }),
  };
  return {
    status: errors.length > 0 ? "error" : "success",
    ...subject,
    ...(!isEmpty(data) && { data }),
  };
};

export const createRenderer = (tools: Tools) => {
  const { follow, hiding, log, notifications, runAction, shown } = tools;
  const isShownBefore = shown.before();
  const { settings, signal } = tools;

  const uncover = ({ cssSelector, selector }: OfferAction) => {
    if (isFilled(selector) || isNode(selector)) {
      for (const element of select(selector)) {
        element.classList.add("at-element-marker");
      }
    }
    hiding.show(cssSelector);
  };
  const renderAction = async (
    action: OfferAction,
    isPageLoad: boolean
  ): Promise<FailedAction> => {
    const { key, selector } = action;
    const found =
      present(selector) &&
      (await whenPresent(selector, settings().selectorsPollingTimeout, signal));
    if (signal.aborted) {
      return action;
    }
    const outcome: FailedAction = found ? action : { ...action, error: true };
    try {
      if (isDue(action) && !(isPageLoad && isShownBefore(action))) {
        const containers = select(selector ?? "");
        await runAction(action, containers);
        shown.add(action);
        log.debug("Action rendered successfully", action);
        log.trace({ action });
        if (isFilled(key)) {
          for (const element of select(selector ?? "")) {
            element.setAttribute(keyName, key);
          }
        }
      }
      return outcome;
    } catch (error) {
      log.warn("Unexpected error", String(error));
      log.trace({ action, error: String(error) });
      return { ...outcome, error: true };
    } finally {
      uncover(action);
    }
  };
  /** Apply every option, and collect what the display notification needs. */
  const renderItem = async (
    item: OfferItem,
    key: string | boolean,
    { isPageLoad = false, page }: { isPageLoad?: boolean; page?: boolean } = {}
  ) => {
    const errors: FailedAction[][] = [];
    const eventTokens: string[] = [];
    const responseTokens: Fields[] = [];
    const options = listIn(item.options).filter(({ type }) => type !== "json");
    const outcomes = await Promise.all(
      options.map(async (option) => {
        const actions = actionsOf(option)
          .filter((action) => isHolder(action) && action.type !== "setJson")
          .map((action) => ({ key, page, ...action }));
        return await Promise.all(
          actions.map((action) => renderAction(action, isPageLoad))
        );
      })
    );
    for (const [index, actions] of outcomes.entries()) {
      const option = options[index];
      if (actions.some(({ error }) => error)) {
        errors.push(actions);
      } else {
        eventTokens.push(...(option?.eventToken ? [option.eventToken] : []));
        responseTokens.push(
          ...(option?.responseTokens ? [option.responseTokens] : [])
        );
      }
    }
    return { errors, eventTokens, responseTokens };
  };
  /** The tokens of offers for this request already counted as displayed. */
  const renderNow = async (
    item: OfferItem,
    subject: Partial<RenderResult>,
    isPageLoad = false
  ) => {
    const { errors } = await renderItem(item, true, { isPageLoad });
    return summarize({ errors, eventTokens: [], responseTokens: [] }, subject);
  };

  const renderPage = async (pageLoad: OfferItem, isPageLoad: boolean) => {
    const result = await renderNow(pageLoad, { pageLoad: true }, isPageLoad);
    void follow(pageLoad, "pageLoadMetrics", notifications.pageEvent);
    return [result];
  };
  const renderMboxes = (mboxes: OfferItem[]) =>
    Promise.all(
      mboxes.map(async (mbox) => {
        const { name = "" } = mbox;
        const result = await renderNow(mbox, { mbox: name });
        void follow(mbox, name, notifications.mboxEvent);
        return result;
      })
    );
  const renderPrefetched = async (mboxes: OfferItem[]) => {
    const rendered = await Promise.all(
      mboxes.map(async (item) => {
        const { name = "" } = item;
        const data = await renderItem(item, name, { page: true });
        void follow(item, name, notifications.mboxEvent);
        return { data, item };
      })
    );
    void notifications.mboxesShown(
      rendered.map(({ data, item }) => ({ item, tokens: data.eventTokens }))
    );
    return rendered.map(({ data, item }) =>
      summarize(data, { mbox: item.name })
    );
  };
  const followPrefetched = async (response: DeliveryResponse) => {
    const { metrics } = itemsIn(response);
    await follow({ metrics }, "prefetchMetrics", notifications.pageEvent);
    return [{ prefetchMetrics: true, status: "success" } as const];
  };

  return {
    hidePage(response: DeliveryResponse) {
      const { pageLoad } = itemsIn(response);
      hiding.hide(cssSelectors(pageLoad ?? {}));
    },
    hideViews(response: DeliveryResponse) {
      hiding.hideViews(itemsIn(response).views.flatMap(cssSelectors));
    },
    /**
     * Show every offer except the views. The library's own page load leaves out
     * what an earlier grant has shown. Failures reject with their results.
     */
    async render(response: DeliveryResponse, isPageLoad = false) {
      const { mboxes, metrics, pageLoad, prefetched } = itemsIn(response);
      const work: Promise<RenderResult[]>[] = [
        ...(isEmpty(pageLoad) || !pageLoad
          ? []
          : [renderPage(pageLoad, isPageLoad)]),
        renderMboxes(mboxes),
        renderPrefetched(prefetched),
        ...(metrics.length > 0 ? [followPrefetched(response)] : []),
      ];
      hiding.showPage();
      const finished = await Promise.all(work);
      const results = finished.flat();
      const errors = results.filter(failed);
      if (errors.length > 0) {
        log.warn("Rendering failed", errors);
      }
      return { errors, results };
    },
    /** Show one view and count it, unless the visitor never left it. */
    async renderView(view: OfferItem) {
      const { name = "", page } = view;
      hiding.hide(cssSelectors(view));
      hiding.showViews();
      const data = await renderItem(view, name, {
        ...(page !== undefined && { page }),
      });
      void follow(view, name, notifications.viewEvent, true);
      const result = summarize(data, { view: name });
      if (failed(result)) {
        log.warn("View rendering failed", view);
      }
      if (page) {
        void notifications.viewShown(view, data.eventTokens);
      }
      return [result];
    },
  };
};
export type Renderer = ReturnType<typeof createRenderer>;
