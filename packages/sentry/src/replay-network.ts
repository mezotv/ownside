import type { Client } from "./client.js";
import { objectOf, inspect, isString, matchesAny, member } from "./detail.js";
import type { Detail } from "./detail.js";
import type { Breadcrumb, BreadcrumbHint } from "./events.js";
import { xhrDataOf } from "./instrument-xhr.js";
import { byteLength } from "./normalize.js";
import { leadingInteger } from "./numbers.js";
import type { ReplaySettings } from "./replay-options.js";
import type { ReplaySpan } from "./replay-vitals.js";
import { argumentsOf, requestBody, textOfBody } from "./request-body.js";
import { filterValues, isOwnRequest } from "./urls.js";
import type { CollectBehavior } from "./urls.js";

type Warning =
  | "BODY_PARSE_ERROR"
  | "BODY_PARSE_TIMEOUT"
  | "MAYBE_JSON_TRUNCATED"
  | "TEXT_TRUNCATED"
  | "UNPARSEABLE_BODY_TYPE"
  | "URL_SKIPPED";
interface Message {
  headers: Record<string, string>;
  size?: number | undefined;
  body?: Detail;
  _meta?: { warnings: Warning[] };
}
interface Content {
  /** The rest of the text was not read. */
  cut?: boolean;
  text?: string | undefined;
  warning?: Warning;
}

const longestBody = 150_000;
const longestWait = 500;

const sizeOf = (body: Detail | BodyInit): number | undefined => {
  if (!body) {
    return;
  }
  if (body instanceof Blob) {
    return body.size;
  }
  if (body instanceof ArrayBuffer) {
    return body.byteLength;
  }
  const text = textOfBody(body);
  return text === undefined ? undefined : byteLength(text);
};
const readBody = (body: Detail): Content => {
  if (!body && !isString(body)) {
    return {};
  }
  const text = textOfBody(body);
  return text === undefined ? { warning: "UNPARSEABLE_BODY_TYPE" } : { text };
};

const contentLength = (header: string | null | undefined) => {
  const size = leadingInteger(header ?? "");
  return Number.isNaN(size) ? undefined : size;
};

const looksLikeJson = (text: string) =>
  (text.startsWith("[") && text.endsWith("]")) ||
  (text.startsWith("{") && text.endsWith("}"));
const shortenBody = (
  text: string,
  cut = false
): Pick<Message, "body" | "_meta"> => {
  const json = cut ? /^[[{]/u.test(text) : looksLikeJson(text);
  if (text.length > longestBody) {
    const start = text.slice(0, longestBody);
    return json
      ? { _meta: { warnings: ["MAYBE_JSON_TRUNCATED"] }, body: start }
      : { _meta: { warnings: ["TEXT_TRUNCATED"] }, body: `${start}\u2026` };
  }
  if (json) {
    try {
      return { body: JSON.parse(text) };
    } catch {
      // It only looked like JSON.
    }
  }
  return { body: text };
};

const skipped = (size: number | undefined): Message => ({
  _meta: { warnings: ["URL_SKIPPED"] },
  headers: {},
  size,
});
const describe = (
  headers: Message["headers"],
  size: number | undefined,
  { cut, text, warning }: Content = {}
): Message | undefined => {
  let message: Message | undefined;
  if (size || cut) {
    message = {
      headers,
      size,
      ...(text ? shortenBody(text, cut) : undefined),
    };
  } else if (Object.keys(headers).length > 0) {
    message = { headers };
  }
  if (warning) {
    const warnings = [...(message?._meta?.warnings ?? []), warning];
    return { ...(message ?? { headers: {} }), _meta: { warnings } };
  }
  return message;
};

interface Rules {
  /** Names to record. */
  names: string[];
  behavior: CollectBehavior;
}
/** What the replay options ask for, as far as `dataCollection` allows it. */
interface NetworkRules {
  settings: ReplaySettings;
  request: Rules & { body: boolean };
  response: Rules & { body: boolean };
}
const readRules = (client: Client, settings: ReplaySettings): NetworkRules => {
  const { httpBodies, httpHeaders } = client.getDataCollectionOptions();
  const { networkCaptureBodies: bodies } = settings;
  return {
    request: {
      behavior: httpHeaders.request,
      body: bodies && httpBodies.includes("outgoingRequest"),
      names: settings.networkRequestHeaders,
    },
    response: {
      behavior: httpHeaders.response,
      body: bodies && httpBodies.includes("incomingResponse"),
      names: settings.networkResponseHeaders,
    },
    settings,
  };
};

const pickHeaders = (
  entries: Iterable<[string, string]>,
  { behavior, names }: Rules
): Message["headers"] => {
  const picked = Object.fromEntries(
    [...entries]
      .map(([name, value]) => [name.toLowerCase(), value] as const)
      .filter(([name, value]) => value && names.includes(name))
  );
  // Without a limit the list of names is the site's own choice.
  return behavior === true ? picked : filterValues(picked, behavior);
};

const fullUrl = (url: string) => {
  if (/^https?:\/\//u.test(url)) {
    return url;
  }
  const resolved = URL.parse(url, document.baseURI);
  if (!resolved || resolved.origin !== new URL(document.baseURI).origin) {
    return url;
  }
  return !url.endsWith("/") && resolved.href.endsWith("/")
    ? resolved.href.slice(0, -1)
    : resolved.href;
};
const wantsDetails = (url: string, settings: ReplaySettings) => {
  const address = fullUrl(url);
  return (
    matchesAny(address, settings.networkDetailAllowUrls) &&
    !matchesAny(address, settings.networkDetailDenyUrls)
  );
};

const requestHeaders = (args: Detail[], rules: Rules) => {
  const source = args.length === 1 && !isString(args[0]) ? args[0] : args[1];
  const headers = member(source, "headers");
  if (args.length > 2 || !headers || Array.isArray(headers)) {
    return {};
  }
  return pickHeaders(
    headers instanceof Headers
      ? headers.entries()
      : Object.entries<string>(objectOf(headers)),
    rules
  );
};

/** Read a copy of the body, but no more of it than a replay can show. */
const readResponse = async (response: Response): Promise<Content> => {
  let late = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reader = response.clone().body?.getReader();
    if (!reader) {
      return {};
    }
    // Until the copy is cancelled the browser keeps all of it for this reader.
    const stop = async () => {
      try {
        await reader.cancel();
      } catch {
        // The stream failed first.
      }
    };
    timer = setTimeout(() => {
      late = true;
      void stop();
    }, longestWait);
    const decoder = new TextDecoder();
    let text = "";
    while (text.length <= longestBody) {
      // oxlint-disable-next-line no-await-in-loop -- chunks arrive one after another
      const { done, value } = await reader.read();
      if (late) {
        return { warning: "BODY_PARSE_TIMEOUT" };
      }
      if (done) {
        return { text: text + decoder.decode() };
      }
      text += decoder.decode(value, { stream: true });
    }
    void stop();
    return { cut: true, text };
  } catch {
    return { warning: "BODY_PARSE_ERROR" };
  } finally {
    clearTimeout(timer);
  }
};
const describeResponse = async (
  response: Response | undefined,
  size: number | undefined,
  details: boolean,
  rules: Rules & { body: boolean }
) => {
  // Reading a body only to measure it would make the browser keep all of it.
  if (!details) {
    return skipped(size);
  }
  if (!response) {
    return;
  }
  const headers = pickHeaders(response.headers.entries(), rules);
  if (!rules.body) {
    return describe(headers, size);
  }
  const content = await readResponse(response);
  const { cut, text } = content;
  const measured = text && !cut && size === undefined ? byteLength(text) : size;
  return describe(headers, measured, content);
};

interface RequestFacts {
  url: string;
  method: Detail;
  statusCode: number;
  requestSize: number | undefined;
  responseSize: number | undefined;
  start: number;
  end: number;
}
const numberOf = (value: Detail | Response) =>
  Number.isFinite(value) ? Number(value) : undefined;
const factsOf = (
  { data = {} }: Breadcrumb,
  hint: BreadcrumbHint
): RequestFacts => {
  const now = Date.now();
  return {
    end: (numberOf(hint.endTimestamp) ?? now) / 1000,
    method: data.method,
    requestSize: numberOf(data.request_body_size),
    responseSize: numberOf(data.response_body_size),
    start: (numberOf(hint.startTimestamp) ?? now) / 1000,
    statusCode: numberOf(data.status_code) ?? 0,
    url: String(data.url ?? ""),
  };
};
const toSpan = (
  type: string,
  { end, method, start, statusCode, url }: RequestFacts,
  request: Message | undefined,
  response: Message | undefined
): ReplaySpan => ({
  data: {
    method,
    request: inspect(request),
    response: inspect(response),
    statusCode,
  },
  end,
  name: url,
  start,
  type,
});

const xhrHeaders = (xhr: XMLHttpRequest) =>
  (xhr.getAllResponseHeaders() ?? "").split("\r\n").flatMap((line) => {
    const [name = "", value] = line.split(": ");
    return value ? [[name, value] satisfies [string, string]] : [];
  });
const readXhr = (xhr: XMLHttpRequest): Content => {
  if (xhr.responseType === "" || xhr.responseType === "text") {
    return { text: xhr.responseText };
  }
  const { response } = xhr;
  if (response instanceof Document) {
    return { text: response.body.outerHTML };
  }
  if (xhr.responseType === "json" && response) {
    return { text: JSON.stringify(response) };
  }
  return response ? { warning: "UNPARSEABLE_BODY_TYPE" } : {};
};

const describeFetch = async (
  breadcrumb: Breadcrumb,
  hint: BreadcrumbHint,
  rules: NetworkRules
) => {
  const facts = factsOf(breadcrumb, hint);
  const details = wantsDetails(facts.url, rules.settings);
  const args = argumentsOf(hint);
  const request = details
    ? describe(
        requestHeaders(args, rules.request),
        facts.requestSize,
        rules.request.body ? readBody(requestBody(args)) : {}
      )
    : skipped(facts.requestSize);
  const response = await describeResponse(
    hint.response instanceof Response ? hint.response : undefined,
    facts.responseSize,
    details,
    rules.response
  );
  return toSpan("resource.fetch", facts, request, response);
};
const describeXhr = (
  xhr: XMLHttpRequest,
  breadcrumb: Breadcrumb,
  hint: BreadcrumbHint,
  rules: NetworkRules
) => {
  const facts = factsOf(breadcrumb, hint);
  const { requestSize, responseSize } = facts;
  if (!wantsDetails(facts.url, rules.settings)) {
    return toSpan(
      "resource.xhr",
      facts,
      skipped(requestSize),
      skipped(responseSize)
    );
  }
  return toSpan(
    "resource.xhr",
    facts,
    describe(
      pickHeaders(
        Object.entries(xhrDataOf(xhr)?.request_headers ?? {}),
        rules.request
      ),
      requestSize,
      rules.request.body ? readBody(inspect(hint.input)) : {}
    ),
    describe(
      pickHeaders(xhrHeaders(xhr), rules.response),
      responseSize,
      rules.response.body ? readXhr(xhr) : {}
    )
  );
};

const addSizes = (
  breadcrumb: Breadcrumb,
  request: number | undefined,
  response: number | undefined
) => {
  const data = breadcrumb.data ?? {};
  if (request !== undefined) {
    data.request_body_size = request;
  }
  if (response !== undefined) {
    data.response_body_size = response;
  }
};
const xhrSize = (xhr: XMLHttpRequest) => {
  const header = xhr.getResponseHeader("content-length");
  if (header) {
    return contentLength(header);
  }
  return xhr.responseType === "json" && xhr.response
    ? byteLength(JSON.stringify(xhr.response))
    : sizeOf(xhr.response);
};

/** Add sizes to request breadcrumbs and report each request to the replay. */
export const watchReplayRequests = (
  client: Client,
  settings: ReplaySettings,
  report: (span: ReplaySpan) => void
) => {
  const rules = readRules(client, settings);
  const finish = (span: ReplaySpan) => {
    if (
      settings._experiments.traceInternals ||
      !isOwnRequest(client, span.name)
    ) {
      report(span);
    }
  };
  const addFetch = async (breadcrumb: Breadcrumb, hint: BreadcrumbHint) => {
    try {
      finish(await describeFetch(breadcrumb, hint, rules));
    } catch {
      // A request that cannot be read is left out of the replay.
    }
  };
  client.on("beforeAddBreadcrumb", (breadcrumb, hint) => {
    if (!breadcrumb.data || !hint) {
      return;
    }
    const { response, xhr } = hint;
    try {
      if (breadcrumb.category === "xhr" && xhr instanceof XMLHttpRequest) {
        addSizes(breadcrumb, sizeOf(inspect(hint.input)), xhrSize(xhr));
        if (breadcrumb.data.url) {
          finish(describeXhr(xhr, breadcrumb, hint, rules));
        }
      } else if (breadcrumb.category === "fetch" && hint.input !== undefined) {
        addSizes(
          breadcrumb,
          sizeOf(requestBody(argumentsOf(hint))),
          response instanceof Response
            ? contentLength(response.headers.get("content-length"))
            : undefined
        );
        void addFetch(breadcrumb, hint);
      }
    } catch {
      // Reading the request must not stop the breadcrumb.
    }
  });
};
