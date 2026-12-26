import { isCallable } from "@ownside/core/callable";
import { later, pendingWork } from "@ownside/core/client";

import { createActionRunner } from "./actions.js";
import {
  createId,
  checksum,
  isEmpty,
  isFilled,
  isHolder,
  isNode,
  isWord,
} from "./checks.js";
import { createContext } from "./context.js";
import { createEvents } from "./events.js";
import { createHiding } from "./hiding.js";
import { acceptsCookies, createIdentity } from "./identity.js";
import { fromLegacyOffers, toLegacyOffers } from "./legacy.js";
import { createLog } from "./log.js";
import { messages } from "./messages.js";
import { createMetrics } from "./metrics.js";
import { createNotifications } from "./notifications.js";
import { createOptIn, notOptedIn } from "./opt-in.js";
import { isSwitchedOn } from "./presence.js";
import { rememberPreview } from "./preview.js";
import { createProviders } from "./providers.js";
import { createRenderer, placeOffers } from "./render.js";
import { createRequests } from "./request.js";
import {
  analyticsDetails,
  createReader,
  itemsIn,
  redirectIn,
  responseTokens,
} from "./response.js";
import { select } from "./select.js";
import type { Config } from "./settings.js";
import type { Shown } from "./shown.js";
import { createTelemetry } from "./telemetry.js";
import { createTransport } from "./transport.js";
import type {
  ApplyOfferOptions,
  ApplyOffersOptions,
  DeliveryRequest,
  DeliveryResponse,
  GetOfferOptions,
  GetOffersOptions,
  Selection,
  SendNotificationsOptions,
  AtjsHooks,
  TargetHost,
  TrackEventOptions,
  TriggerViewOptions,
} from "./types.js";
import { createViews } from "./views.js";
import { createVisitorLink } from "./visitor.js";

const longestName = 250;
const init = "[page-init]";

const problemWithMbox = (mbox: string) => {
  if (!isFilled(mbox)) {
    return messages.mboxRequired;
  }
  return mbox.length > longestName ? messages.mboxTooLong : undefined;
};
const problemWithOffer = (options: GetOfferOptions) => {
  if (!isHolder(options)) {
    return messages.optionsRequired;
  }
  const problem = problemWithMbox(options.mbox);
  if (problem) {
    return problem;
  }
  if (!isCallable(options.success)) {
    return messages.successRequired;
  }
  return isCallable(options.error) ? undefined : messages.errorRequired;
};
const problemWithRequest = (options: GetOffersOptions) => {
  if (!isHolder(options)) {
    return messages.optionsRequired;
  }
  const { request } = options;
  if (!isHolder(request)) {
    return messages.requestRequired;
  }
  return isHolder(request.execute) || isHolder(request.prefetch)
    ? undefined
    : messages.executeRequired;
};
const problemWithNotifications = (options: SendNotificationsOptions) => {
  if (!isHolder(options)) {
    return messages.optionsRequired;
  }
  const { request } = options;
  if (!isHolder(request)) {
    return messages.requestRequired;
  }
  if (isHolder(request.execute) || isHolder(request.prefetch)) {
    return messages.executeNotAllowed;
  }
  return Array.isArray(request.notifications)
    ? undefined
    : messages.notificationsRequired;
};
const problemWithApply = (options: ApplyOfferOptions) =>
  isHolder(options)
    ? (problemWithMbox(options.mbox) ??
      (Array.isArray(options.offer) ? undefined : messages.offerRequired))
    : messages.optionsRequired;
const problemWithResponse = (options: ApplyOffersOptions) => {
  if (!isHolder(options)) {
    return messages.optionsRequired;
  }
  return isHolder(options.response) ? undefined : messages.responseRequired;
};
const problemWithTracking = (options: TrackEventOptions) =>
  isHolder(options) ? problemWithMbox(options.mbox) : messages.optionsRequired;

const failure = (error: Error | string) =>
  error instanceof Error ? error : new Error(error);
/** Rejected calls carry the reason as `error`, as in Adobe's library. */
const invalid = (error: string) =>
  Object.assign(new Error(error), { error, valid: false });
const placeOf = (selector: Selection | undefined): Selection =>
  isFilled(selector) || isNode(selector) ? selector : "head";
const hasOffers = (response: DeliveryResponse) => {
  const { mboxes, pageLoad, prefetched, views } = itemsIn(response);
  return [
    pageLoad,
    response.prefetch?.pageLoad,
    mboxes,
    prefetched,
    views,
  ].some((part) => !isEmpty(part));
};

const mark = (selector: Selection) => {
  for (const element of select(selector)) {
    element.classList.add("at-element-marker");
  }
};

/** The features of at.js while the visitor's consent lasts. */
export const createLibrary = (
  host: TargetHost,
  settings: () => Config,
  hooks: AtjsHooks,
  shown: Shown,
  signal: AbortSignal
) => {
  const log = createLog(host, settings(), signal);
  const optIn = createOptIn(host, settings);
  const identity = createIdentity(settings, optIn, signal);
  const telemetry = createTelemetry(settings().telemetryEnabled, signal);
  const visitor = createVisitorLink(host, settings, log, signal);
  const providers = createProviders(host, log, signal);
  const requests = createRequests({
    context: createContext(),
    host,
    identity,
    optIn,
    providers,
    settings,
    telemetry,
    visitor,
  });
  const tools = { identity, log, settings, signal, telemetry };
  const transport = createTransport(tools);
  const read = createReader(tools);
  const sendEvent = createEvents(identity, signal);
  const notifications = createNotifications({
    host,
    log,
    requests,
    settings,
    transport,
  });
  const hiding = createHiding(settings, signal);
  const renderer = createRenderer({
    follow: createMetrics(settings, log, signal),
    hiding,
    log,
    notifications,
    runAction: createActionRunner(hooks, settings, signal),
    settings,
    shown,
    signal,
  });
  const views = createViews(renderer, notifications, sendEvent, log);
  const pending = pendingWork();
  let impression: string | undefined;

  const isEnabled = () =>
    settings().enabled &&
    acceptsCookies(settings()) &&
    !isSwitchedOn("mboxDisable");
  /** Say why a call has no effect. */
  const refusal = (source: string, problem?: string) => {
    const reason =
      problem ?? (isEnabled() ? undefined : messages.deliveryDisabled);
    if (reason) {
      log.warn(source, reason);
      log.trace({ error: reason, source });
    }
    return reason;
  };

  const deliver = async (
    request: DeliveryRequest,
    {
      consumer,
      mbox,
      params = {},
      timeout,
    }: Pick<GetOfferOptions, "params" | "timeout"> & {
      consumer: string | undefined;
      mbox?: string;
    }
  ) => {
    signal.throwIfAborted();
    const analytics = requests.analytics(consumer, request);
    const complete = {
      ...request,
      ...(!isEmpty(analytics) && {
        experienceCloud: { ...request.experienceCloud, analytics },
      }),
    };
    sendEvent("REQUEST_START", { mbox });
    try {
      const prepared = await requests.prepare(complete, params);
      signal.throwIfAborted();
      const answer = await transport.deliver(prepared, timeout);
      const response = await read(prepared, answer);
      signal.throwIfAborted();
      log.debug("request succeeded", response);
      sendEvent("REQUEST_SUCCEEDED", {
        analyticsDetails: analyticsDetails(response),
        mbox,
        redirect: redirectIn(response) !== undefined,
        responseTokens: responseTokens(response),
      });
      // A listener can end consent, and nothing may show after that.
      signal.throwIfAborted();
      return response;
    } catch (error) {
      const reason = failure(error instanceof Error ? error : String(error));
      if (!signal.aborted) {
        log.warn("request failed", reason);
      }
      sendEvent("REQUEST_FAILED", { error: reason, mbox });
      throw reason;
    }
  };
  const requestOffers = async ({
    consumerId,
    page = true,
    request,
    timeout,
  }: GetOffersOptions) => {
    impression = page || impression === undefined ? createId() : impression;
    return await deliver(
      { ...request, impressionId: request.impressionId || impression },
      { consumer: consumerId ?? settings().globalMboxName, timeout }
    );
  };

  /** Leave for another page. An offer cannot run code through its address. */
  const redirect = (address: string) => {
    log.debug("Redirect action", address);
    sendEvent("CONTENT_RENDERING_REDIRECT", { url: address });
    later(signal, 0, () => {
      const target = URL.canParse(address, document.baseURI)
        ? new URL(address, document.baseURI)
        : undefined;
      if (target?.protocol === "https:" || target?.protocol === "http:") {
        location.replace(address);
      }
    });
  };
  const show = async (
    response: DeliveryResponse,
    { isPageLoad = false, mbox }: { isPageLoad?: boolean; mbox?: string } = {}
  ) => {
    const { errors, results } = await renderer.render(response, isPageLoad);
    if (errors.length > 0) {
      sendEvent("CONTENT_RENDERING_FAILED", { error: errors });
    } else if (results.length > 0) {
      sendEvent("CONTENT_RENDERING_SUCCEEDED", { execution: results, mbox });
    }
  };
  const showNothing = (selector: Selection, mbox?: string) => {
    log.debug(messages.noActions);
    mark(selector);
    hiding.showPage();
    sendEvent("CONTENT_RENDERING_NO_OFFERS", { mbox });
  };
  const apply = async (
    selector: Selection,
    response: DeliveryResponse,
    {
      isHidden = false,
      isPageLoad = false,
    }: { isHidden?: boolean; isPageLoad?: boolean } = {}
  ) => {
    if (signal.aborted) {
      return;
    }
    if (!hasOffers(response)) {
      showNothing(selector);
      views.settle();
      return;
    }
    const placed = placeOffers(response, selector);
    const address = redirectIn(placed);
    if (address) {
      redirect(address);
      views.settle();
      return;
    }
    sendEvent("CONTENT_RENDERING_START");
    if (signal.aborted) {
      return;
    }
    views.remember(itemsIn(placed).views);
    views.settle();
    if (!isHidden) {
      renderer.hidePage(placed);
    }
    await show(placed, { isPageLoad });
  };

  const track = async (options: TrackEventOptions) => {
    const { mbox, params, type = "display" } = options;
    if (!optIn.allowsTarget()) {
      log.warn(messages.trackEventFailed, notOptedIn);
      options.error?.("error", notOptedIn);
      return;
    }
    const given = isHolder(params) ? params : {};
    if (await notifications.track(mbox, type, given)) {
      options.success?.();
    } else {
      options.error?.("unknown", messages.trackEventFailed);
    }
  };

  const failPage = (error: Error | string) => {
    if (signal.aborted) {
      return;
    }
    log.warn(init, "View delivery error", error);
    log.trace({ error: String(error), source: init });
    views.settle();
    hiding.showPage();
  };
  const loadPage = async () => {
    if (refusal(init)) {
      return;
    }
    const { pageLoadEnabled, serverState, timeout, viewsEnabled } = settings();
    if (!isEmpty(serverState?.request) && !isEmpty(serverState?.response)) {
      const { request = {}, response = {} } = serverState ?? {};
      const { execute, prefetch, ...rest } = response;
      const wanted: DeliveryResponse = {
        ...rest,
        ...(execute?.pageLoad &&
          pageLoadEnabled && { execute: { pageLoad: execute.pageLoad } }),
        ...(prefetch && {
          prefetch: {
            ...(prefetch.metrics && { metrics: prefetch.metrics }),
            ...(prefetch.views && viewsEnabled && { views: prefetch.views }),
          },
        }),
      };
      log.trace({ serverState, source: init });
      renderer.hidePage(wanted);
      renderer.hideViews(wanted);
      telemetry.addServerState(
        // SAFETY: The page passes on the request that its server sent.
        (request as { requestId?: string }).requestId
      );
      await apply("head", await read(request, wanted), {
        isHidden: true,
        isPageLoad: true,
      });
      return;
    }
    if (!pageLoadEnabled && !viewsEnabled) {
      log.debug(init, messages.pageLoadDisabled);
      log.trace({ error: messages.pageLoadDisabled, source: init });
      return;
    }
    hiding.hidePage();
    const request: DeliveryRequest = {
      ...(pageLoadEnabled && { execute: { pageLoad: {} } }),
      ...(viewsEnabled && { prefetch: { views: [{}] } }),
    };
    log.trace({ request, source: init });
    await optIn.whenAllowed();
    const response = await requestOffers({ request, timeout });
    await apply("head", response, { isPageLoad: true });
  };

  const timed = (selector: Selection) => {
    const started = performance.now();
    return () =>
      telemetry.addRendering(
        checksum(String(selector)),
        performance.now() - started
      );
  };
  rememberPreview(settings());
  sendEvent("LIBRARY_LOADED");

  return {
    applyOffer(options: ApplyOfferOptions) {
      const source = "[applyOffer()]";
      const selector = placeOf(options?.selector);
      const finish = timed(selector);
      if (refusal(source, problemWithApply(options))) {
        mark(selector);
        return;
      }
      log.trace({ options, source });
      const { mbox, offer } = options;
      if (offer.length === 0) {
        showNothing(selector, mbox);
      } else {
        const forPage = mbox === settings().globalMboxName;
        const placed = placeOffers(
          fromLegacyOffers(mbox, offer, forPage),
          selector
        );
        const address = redirectIn(placed);
        if (address) {
          redirect(address);
        } else {
          sendEvent("CONTENT_RENDERING_START", { mbox });
          if (signal.aborted) {
            return;
          }
          renderer.hidePage(placed);
          void pending.track(show(placed, { mbox }));
        }
      }
      finish();
    },
    async applyOffers(options: ApplyOffersOptions) {
      const source = "[applyOffers()]";
      const selector = placeOf(options?.selector);
      const finish = timed(selector);
      const problem = problemWithResponse(options);
      const reason = refusal(source, problem);
      if (reason) {
        mark(selector);
        throw problem ? invalid(problem) : new Error(reason);
      }
      log.trace({ options, source });
      await pending.track(apply(selector, options.response));
      finish();
    },
    flush: pending.settled,
    async getOffer(options: GetOfferOptions) {
      const source = "[getOffer()]";
      const problem = problemWithOffer(options);
      const reason = refusal(source, problem);
      if (reason) {
        if (!problem) {
          options.error("warning", reason);
        }
        return;
      }
      log.trace({ options, source });
      const { mbox, params, timeout } = options;
      try {
        await optIn.whenAllowed();
      } catch {
        // Target stays silent for visitors who did not opt in.
        return;
      }
      let offers;
      try {
        const execute =
          mbox === settings().globalMboxName
            ? { pageLoad: {} }
            : { mboxes: [{ index: 0, name: mbox }] };
        const response = await deliver(
          { execute },
          {
            consumer: mbox,
            mbox,
            params: isHolder(params) ? params : {},
            timeout,
          }
        );
        offers = toLegacyOffers(response);
      } catch (error) {
        const cause = error instanceof Error ? error : String(error);
        options.error(
          "unknown",
          failure(signal.aborted ? messages.stopped : cause)
        );
        return;
      }
      options.success(offers);
    },
    async getOffers(options: GetOffersOptions) {
      const source = "[getOffers()]";
      const problem = problemWithRequest(options);
      const reason = refusal(source, problem);
      if (reason) {
        throw problem ? invalid(problem) : new Error(reason);
      }
      log.trace({ options, source });
      await optIn.whenAllowed();
      return await requestOffers(options);
    },
    loadPage() {
      void pending.track(
        (async () => {
          try {
            await loadPage();
          } catch (error) {
            failPage(error instanceof Error ? error : String(error));
          }
        })()
      );
    },
    sendNotifications(options: SendNotificationsOptions) {
      const source = "[sendNotifications()]";
      if (refusal(source, problemWithNotifications(options))) {
        return;
      }
      log.trace({ options, source });
      if (!optIn.allowsTarget()) {
        log.warn(source, notOptedIn);
        return;
      }
      const { consumerId, request } = options;
      void notifications.sendGiven(
        consumerId ?? settings().globalMboxName,
        request.notifications
      );
    },
    trackEvent(options: TrackEventOptions) {
      const source = "[trackEvent()]";
      const problem = problemWithTracking(options);
      const reason = refusal(source, problem);
      if (reason) {
        if (!problem) {
          options.error?.("warning", reason);
        }
        return;
      }
      log.trace({ options, source });
      const { preventDefault, selector, type } = options;
      if (!isFilled(type) || !(isFilled(selector) || isNode(selector))) {
        void track(options);
        return;
      }
      for (const element of select(selector)) {
        for (const name of type.split(/\s+/u).filter(Boolean)) {
          element.addEventListener(
            name,
            (event) => {
              void track(options);
              if (preventDefault) {
                event.preventDefault();
                event.stopPropagation();
              }
            },
            { signal }
          );
        }
      }
    },
    triggerView(name: string, options?: TriggerViewOptions) {
      const source = "[triggerView()]";
      if (!settings().viewsEnabled) {
        log.warn(source, messages.viewsDisabled);
        return;
      }
      if (!isWord(name) || !isFilled(name)) {
        log.warn(source, messages.viewName);
        log.trace({ error: messages.viewName, source, view: name });
        return;
      }
      const visit = {
        impressionId: createId(),
        name: name.toLowerCase(),
        page: !options || isEmpty(options) || Boolean(options.page),
      };
      log.trace({ options: visit, source, view: visit.name });
      views.trigger(visit);
    },
  };
};
export type Library = ReturnType<typeof createLibrary>;
