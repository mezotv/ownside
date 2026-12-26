import { fillAttributes } from "./attributes.js";
import { inspect } from "./detail.js";
import { names } from "./names.js";
import type { Integration } from "./options.js";
import { originalOf, patch } from "./patch.js";
import { filterUrl, filterValues } from "./urls.js";

export const pageHeaders = () => {
  const headers: Record<string, string> = {};
  if (document.referrer) {
    headers.Referer = document.referrer;
  }
  if (navigator.userAgent) {
    headers["User-Agent"] = navigator.userAgent;
  }
  return headers;
};
const isLocal = () =>
  location.protocol === "file:" ||
  ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ||
  location.hostname.endsWith(".localhost");

/** Add the page address, referrer and browser to events. */
export const httpContextIntegration = (): Integration => ({
  name: "HttpContext",
  preprocessEvent(event, _hint, client) {
    const found = pageHeaders();
    const { httpHeaders, urlQueryParams } = client.getDataCollectionOptions();
    const own = Object.entries(event.request?.headers ?? {}).filter(
      ([key]) => !(key in found)
    );
    const headers = {
      ...filterValues(found, httpHeaders.request),
      ...Object.fromEntries(own),
    };
    event.request = {
      url: filterUrl(location.href, urlQueryParams),
      ...event.request,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
    };
  },
  processSpan(span, client) {
    const { httpHeaders, urlQueryParams } = client.getDataCollectionOptions();
    const headers = filterValues(pageHeaders(), httpHeaders.request);
    fillAttributes(span, {
      [names.localhost]: isLocal(),
      [names.userAgent]: headers["User-Agent"],
    });
    if (span.is_segment) {
      const isRequest = span.attributes[names.op] === "http.client";
      fillAttributes(span, {
        [names.url]: isRequest
          ? undefined
          : filterUrl(location.href, urlQueryParams),
        "http.request.header.referer": headers.Referer
          ? [headers.Referer]
          : undefined,
      });
    }
  },
});

const readCulture = () => {
  const { calendar, locale, timeZone } =
    Intl.DateTimeFormat().resolvedOptions();
  return { calendar, locale, timezone: timeZone };
};
/** Add the visitor's locale, calendar and time zone. */
export const cultureContextIntegration = (): Integration => ({
  name: "CultureContext",
  preprocessEvent(event) {
    event.contexts = {
      ...event.contexts,
      culture: { ...readCulture(), ...event.contexts?.culture },
    };
  },
  processSegmentSpan(span) {
    const { calendar, locale, timezone } = readCulture();
    fillAttributes(span, {
      "culture.calendar": calendar,
      "culture.locale": locale,
      "culture.timezone": timezone,
    });
  },
});

/** Show the page's own source when it prints a function that was wrapped. */
export const functionToStringIntegration = (): Integration => ({
  name: "FunctionToString",
  setup({ hub }) {
    hub.topics.once("function-to-string", () => {
      patch(
        hub,
        Function.prototype,
        "toString",
        (native) =>
          function toString(this: () => void) {
            return native.call(originalOf(inspect(this)) ?? this);
          }
      );
    });
  },
});

/** Connect spans of AI calls to the conversation set on the scope. */
export const conversationIdIntegration = (): Integration => ({
  name: "ConversationId",
  setup(client) {
    client.on("spanStart", (span) => {
      const { hub } = client;
      const id =
        hub.scope.getScopeData().conversationId ||
        hub.isolationScope.getScopeData().conversationId;
      if (id) {
        const { data, description, op } = span.getStaticSpanJSON();
        if (
          op?.startsWith("gen_ai.") ||
          data["ai.operationId"] ||
          description?.startsWith("ai.")
        ) {
          span.setAttribute(names.conversation, id);
        }
      }
    });
  },
});
