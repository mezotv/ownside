import { aroundCall } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { baseAddress } from "../scrub.js";
import type { RequestRule } from "../settings.js";
import { describeBody, isReadable } from "./request-body.js";
import type { Body, BodyRules } from "./request-body.js";
import { allFields, parsePaths } from "./request-fields.js";
import { fetchReply, readStream, requestReply } from "./request-reply.js";
import type { HeaderPairs, Reply } from "./request-reply.js";

const feature = 4;

interface SentRequest {
  body: Body;
  headers: HeaderPairs;
  method: string;
  url: string;
}

/** 0 records nothing, 1 everything and 2 the listed fields. */
const pathsFor = (mode: number, lines: string[]) => {
  if (mode === 1) {
    return allFields;
  }
  return mode === 2 ? parsePaths(lines) : undefined;
};

const compileRule = (rule: RequestRule) => {
  try {
    // Accounts write these expressions for browsers without Unicode mode.
    // oxlint-disable-next-line require-unicode-regexp -- Unicode mode rejects some of them.
    const pattern = new RegExp(rule.url);
    return [
      {
        pattern,
        request: pathsFor(rule.request, rule.requestFields),
        response: pathsFor(rule.response, rule.responseFields),
      },
    ];
  } catch {
    return [];
  }
};

/** One rule that records nothing decides for all others. */
const together = (rules: (typeof allFields | undefined)[]): BodyRules => {
  const known = rules.filter((paths) => paths !== undefined);
  return known.length === rules.length ? known : [];
};

const listHeaders = (headers: HeaderPairs, allowed: Set<string>) =>
  headers
    .map(([name, value]) => {
      const key = name.toLowerCase();
      return `${key}${allowed.has(key) ? `: ${value}` : ""}\r\n`;
    })
    .join("");

/** Write each request with its reply as one event. */
class RequestLog {
  readonly #scope: Scope;
  readonly #rules: ReturnType<typeof compileRule>;
  #rows: Parameters<Scope["record"]>[1][] = [];

  constructor(scope: Scope) {
    this.#scope = scope;
    this.#rules = scope.page.settings.requestRules.flatMap(compileRule);
  }

  readonly write = () => {
    const rows = this.#rows;
    this.#rows = [];
    for (const row of rows) {
      this.#scope.record(kinds.request, row);
    }
  };

  async add(sent: SentRequest, answer: Promise<Reply>) {
    const { page, scrub, view } = this.#scope;
    const url = URL.parse(sent.url, baseAddress(view))?.href ?? sent.url;
    if (/^data:/iu.test(sent.url) || this.#isOwn(url)) {
      return;
    }
    const { maximumPayload, requestHeaders, responseHeaders } =
      page.settings.organization;
    const start = Date.now();
    const rules = this.#rules.filter(({ pattern }) => pattern.test(url));
    const request = await describeBody(
      sent.body,
      together(rules.map((rule) => rule.request)),
      maximumPayload
    );
    const reply = await answer;
    const duration = Date.now() - start;
    const response = await describeBody(
      reply.body,
      together(rules.map((rule) => rule.response)),
      maximumPayload
    );
    this.#rows.push([
      sent.method,
      scrub.url(url),
      duration,
      reply.status,
      listHeaders(sent.headers, new Set(requestHeaders)),
      listHeaders(reply.headers, new Set(responseHeaders)),
      start,
      request.size,
      response.size,
      request.text ?? null,
      response.text ?? null,
      Number(request.size !== 0 || Boolean(request.text)),
      Number(response.size !== 0 || Boolean(response.text)),
      reply.state,
    ]);
  }

  /** Recording the uploads of the recording would never end. */
  #isOwn(url: string) {
    const { recorder } = this.#scope.page.environment.hosts;
    return (
      url.includes(recorder.replace(/^rs\./u, "")) &&
      /\/rec\/(?:beacon|bundle|page|queryResources|uploadResource)/u.test(url)
    );
  }
}

const headerPairs = (headers: HeadersInit | undefined): HeaderPairs => {
  if (!headers) {
    return [];
  }
  const isList = Symbol.iterator in headers;
  // SAFETY: Header objects and lists give pairs, and any other value is a record of texts.
  return isList
    ? [...(headers as Iterable<[string, string]>)]
    : Object.entries(headers as Record<string, string>);
};
const contentType = (headers: HeaderPairs) =>
  headers.find(([name]) => name.toLowerCase() === "content-type")?.[1];

const isStream = (body: Body): body is ReadableStream<Uint8Array> =>
  Object.prototype.toString.call(body) === "[object ReadableStream]";
const isRequest = (input: RequestInfo | URL): input is Request =>
  Object.prototype.toString.call(input) === "[object Request]";

const watchFetch = (scope: Scope, log: RequestLog) => {
  const { page, signal, view } = scope;
  const { maximumPayload } = page.settings.organization;
  const copies = new WeakMap<object, Promise<string>>();
  const describe = async (
    input: RequestInfo | URL,
    init: RequestInit | undefined
  ): Promise<SentRequest> => {
    const request = isRequest(input) ? input : undefined;
    return {
      body:
        (init && ((await copies.get(init)) ?? init.body)) ??
        (request && ((await copies.get(request)) ?? request.body)),
      headers: headerPairs(init?.headers ?? request?.headers),
      method: init?.method ?? request?.method ?? "GET",
      url: request?.url ?? String(input),
    };
  };
  aroundCall(
    scope,
    view,
    "fetch",
    (_view, [input, init]) => {
      // The body of a request can only be read once, so take a copy before the browser reads it.
      if (
        isRequest(input) &&
        input.body &&
        isReadable(input.headers.get("content-type"))
      ) {
        const { body } = input.clone();
        if (body) {
          copies.set(input, readStream(body, maximumPayload, signal));
        }
      }
      if (
        init &&
        isStream(init.body) &&
        isReadable(contentType(headerPairs(init.headers)))
      ) {
        const [sent, copy] = init.body.tee();
        init.body = sent;
        copies.set(init, readStream(copy, maximumPayload, signal));
      }
    },
    (_view, [input, init], result) => {
      const answer = fetchReply(result);
      const add = async () => {
        await log.add(await describe(input, init), answer);
      };
      void add();
    }
  );
};

const watchXhr = (scope: Scope, log: RequestLog) => {
  const { prototype } = scope.view.XMLHttpRequest;
  const opened = new WeakMap<XMLHttpRequest, Omit<SentRequest, "body">>();
  aroundCall(scope, prototype, "open", (request, [method, url]) => {
    opened.set(request, { headers: [], method, url: String(url) });
  });
  aroundCall(scope, prototype, "setRequestHeader", (request, [name, value]) => {
    opened.get(request)?.headers.push([name, value]);
  });
  aroundCall(scope, prototype, "send", (request, [body]) => {
    const sent = opened.get(request);
    if (sent) {
      opened.delete(request);
      void log.add({ ...sent, body }, requestReply(request));
    }
  });
};

/** Record the requests of the page. Without a rule only their sizes and results are kept. */
export const watchRequests: CreateWatcher = (scope) => {
  if (!scope.page.settings.flags.AjaxWatcher) {
    return;
  }
  scope.record(kinds.features, [feature, true]);
  const log = new RequestLog(scope);
  watchXhr(scope, log);
  watchFetch(scope, log);
  scope.collect(log.write);
};
