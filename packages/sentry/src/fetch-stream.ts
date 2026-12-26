import { isStream, watchFetch, watchFetchEnd } from "./instrument-fetch.js";
import { names } from "./names.js";
import type { Integration } from "./options.js";
import type { Span } from "./quiet-span.js";
import {
  domainOf,
  filterUrl,
  sanitizeAddress,
  shortenDataUrl,
} from "./urls.js";

const longestStream = 90_000;

/** Measure how long a streamed response keeps arriving after its headers. */
export const fetchStreamPerformanceIntegration = (): Integration => ({
  name: "FetchStreamPerformance",
  setup(client) {
    const { hub } = client;
    const streams = new WeakMap<
      Response,
      { span: Span; timer: ReturnType<typeof setTimeout> }
    >();
    watchFetchEnd(hub, ({ endTimestamp, response }) => {
      const stream = streams.get(response);
      if (stream) {
        stream.span.end(endTimestamp);
        clearTimeout(stream.timer);
      }
    });
    watchFetch(hub, ({ endTimestamp, fetchData, response }) => {
      if (!endTimestamp || !response || !isStream(response)) {
        return;
      }
      const { method, url } = fetchData;
      const domain = domainOf(url, location.origin);
      const path = url.startsWith("data:")
        ? shortenDataUrl(url)
        : sanitizeAddress(url);
      const { urlQueryParams } = client.getDataCollectionOptions();
      const span = hub.tracer.startInactive({
        attributes: {
          [names.domain]: domain,
          [names.method]: method,
          [names.op]: "http.client.stream",
          [names.origin]: "auto.http.browser.stream",
          [names.url]: filterUrl(shortenDataUrl(url), urlQueryParams),
          type: "fetch",
        },
        name: client.streaming
          ? `${method}${domain ? ` ${domain}` : ""}`
          : `${method} ${path}`,
        startTime: endTimestamp,
      });
      const timer = setTimeout(() => span.end(), longestStream);
      hub.onDispose(() => clearTimeout(timer));
      streams.set(response, { span, timer });
    });
  },
});
