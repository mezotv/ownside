import { wallSeconds } from "./clock.js";
import { objectOf, inspect } from "./detail.js";
import { componentName, describeElement } from "./elements.js";
import type { Breadcrumb, BreadcrumbHint } from "./events.js";
import { describeEvent } from "./exceptions.js";
import type { Hub } from "./hub.js";
import { watchDom } from "./instrument-dom.js";
import type { DomSignal } from "./instrument-dom.js";
import { watchFetch } from "./instrument-fetch.js";
import type { FetchSignal } from "./instrument-fetch.js";
import { watchHistory } from "./instrument-history.js";
import { watchXhr } from "./instrument-xhr.js";
import type { XhrSignal } from "./instrument-xhr.js";
import type { Integration } from "./options.js";
import { splitUrl } from "./urls.js";

/** Record what happened before an error. */
export const addBreadcrumb = (
  hub: Hub,
  breadcrumb: Breadcrumb,
  hint?: BreadcrumbHint
) => {
  const { client } = hub;
  const { beforeBreadcrumb, maxBreadcrumbs = 100 } = client?.getOptions() ?? {};
  if (!client || maxBreadcrumbs <= 0) {
    return;
  }
  let entry: Breadcrumb | null = { timestamp: wallSeconds(), ...breadcrumb };
  if (beforeBreadcrumb) {
    try {
      entry = beforeBreadcrumb(entry, hint);
    } catch {
      entry = null;
    }
  }
  if (entry !== null) {
    client.emit("beforeAddBreadcrumb", entry, hint);
    hub.isolationScope.addBreadcrumb(entry, maxBreadcrumbs);
  }
};

export interface DomOptions {
  serializeAttribute?: string | string[];
  maxStringLength?: number;
}
export interface BreadcrumbOptions {
  dom?: boolean | DomOptions;
  fetch?: boolean;
  history?: boolean;
  sentry?: boolean;
  xhr?: boolean;
}

const levelOf = (status: number | undefined) => {
  if (!status || status < 400) {
    return;
  }
  return status < 500 ? "warning" : "error";
};

const addDom = (hub: Hub, options: DomOptions, signal: DomSignal) => {
  const { maxStringLength, serializeAttribute = [] } = options;
  const { event, global, name } = signal;
  const target = event.target instanceof Node ? event.target : null;
  const message = describeElement(
    target,
    [serializeAttribute].flat(),
    maxStringLength && Math.min(maxStringLength, 1024)
  );
  if (!message) {
    return;
  }
  const breadcrumb: Breadcrumb = { category: `ui.${name}`, message };
  const component = componentName(event.target);
  if (component) {
    breadcrumb.data = { "ui.component_name": component };
  }
  addBreadcrumb(hub, breadcrumb, { event, global, name });
};
const addXhr = (hub: Hub, signal: XhrSignal) => {
  const { data, endTimestamp, startTimestamp, xhr } = signal;
  if (!endTimestamp || xhr.readyState !== XMLHttpRequest.DONE) {
    return;
  }
  const { body, method, status_code, url } = data;
  const hint = { endTimestamp, input: body, startTimestamp, xhr };
  const breadcrumb: Breadcrumb = {
    category: "xhr",
    data: { method, status_code, url },
    level: levelOf(status_code),
    type: "http",
  };
  hub.client?.emit("beforeOutgoingRequestBreadcrumb", breadcrumb, hint);
  addBreadcrumb(hub, breadcrumb, hint);
};
const addFetch = (hub: Hub, signal: FetchSignal) => {
  const { args, endTimestamp, error, fetchData, response, startTimestamp } =
    signal;
  const own =
    fetchData.url.includes("sentry_key") && fetchData.method === "POST";
  if (!endTimestamp || own) {
    return;
  }
  const hint: BreadcrumbHint = {
    endTimestamp,
    input: inspect(args),
    startTimestamp,
  };
  const breadcrumb: Breadcrumb = { category: "fetch", type: "http" };
  if (error) {
    hint.data = error;
    breadcrumb.data = objectOf(fetchData);
    breadcrumb.level = "error";
  } else {
    hint.response = response;
    breadcrumb.data = { ...fetchData, status_code: response?.status };
    breadcrumb.level = levelOf(response?.status);
  }
  hub.client?.emit("beforeOutgoingRequestBreadcrumb", breadcrumb, hint);
  addBreadcrumb(hub, breadcrumb, hint);
};

/** Shorten an address on the page's own origin to its path, query and hash. */
const relativeTo = (url: string, here: ReturnType<typeof splitUrl>) => {
  const parts = splitUrl(url);
  return parts.protocol === here.protocol && parts.host === here.host
    ? parts.relative
    : url;
};
const addNavigation = (hub: Hub, from: string | undefined, to: string) => {
  const here = splitUrl(location.href);
  const known = from && splitUrl(from).path ? from : location.href;
  addBreadcrumb(hub, {
    category: "navigation",
    data: { from: relativeTo(known, here), to: relativeTo(to, here) },
  });
};

/** Record clicks, key presses, requests, navigations and sent events. */
export const breadcrumbsIntegration = (
  options: BreadcrumbOptions = {}
): Integration => ({
  name: "Breadcrumbs",
  setup(client) {
    const { hub } = client;
    const { dom = true, fetch: requests = true, history = true } = options;
    const { sentry = true, xhr = true } = options;
    const current = () => hub.client === client;
    if (dom) {
      const settings: DomOptions = dom === true ? {} : dom;
      watchDom(hub, (signal) => current() && addDom(hub, settings, signal));
    }
    if (xhr) {
      watchXhr(hub, (signal) => current() && addXhr(hub, signal));
    }
    if (requests) {
      watchFetch(hub, (signal) => current() && addFetch(hub, signal));
    }
    if (history) {
      watchHistory(
        hub,
        ({ from, to }) => current() && addNavigation(hub, from, to)
      );
    }
    if (sentry) {
      client.on("beforeSendEvent", (event) => {
        if (current()) {
          const kind = event.type === "transaction" ? "transaction" : "event";
          addBreadcrumb(
            hub,
            {
              category: `sentry.${kind}`,
              event_id: event.event_id,
              level: event.level,
              message: describeEvent(event),
            },
            { event: inspect(event) }
          );
        }
      });
    }
  },
});
