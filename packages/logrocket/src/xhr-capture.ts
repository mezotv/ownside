import { exposeGlobal } from "@ownside/core/client";

import { guarded, inspect, isString } from "./items.js";
import type { Item } from "./items.js";
import type { Network } from "./network.js";

const surveyAnswers = /^https:\/\/production.wootric.com\/responses/u;
const accessNotice = "LogRocket: Error accessing response.";
const binaryNotice = "LogRocket skipped consuming a binary body.";
const statuses = { aborted: 499, offline: 1001, timeout: 444 };

interface NativeWindow {
  _lrXMLHttpRequest?: typeof XMLHttpRequest;
}
interface Call {
  base: string;
  body?: Item;
  headers: Record<string, string>;
  id: string;
  isDone: boolean;
  isSent: boolean;
  method: string;
  responseHeaders: Record<string, string>;
  start?: number;
  status: number;
  url: string;
}
interface XhrOptions {
  isOwn: (url: string) => boolean;
  isRecording: () => boolean;
  network: Network;
  /** Address of the session, which a survey answer links to. */
  sessionURL: () => string | null | undefined;
  shouldAugmentNPS: boolean;
  shouldCloneResponse: boolean;
  shouldParseXHRBlob: boolean;
  signal: AbortSignal;
}

const readHeaders = (text: string) => {
  const headers: Record<string, string> = {};
  for (const line of text.split(/[\r\n]+/u)) {
    const split = line.indexOf(":");
    const name = line.slice(0, Math.max(0, split));
    const value = line.slice(split + 1).trim();
    headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
  }
  return headers;
};
const linkSession = (address: string, session: string) => {
  const link = new URL(session);
  link.searchParams.set("nps", "wootric");
  const url = new URL(address);
  const feedback = url.searchParams.get("response[text]");
  url.searchParams.set(
    "response[text]",
    `${feedback ? `${feedback}\n\n` : ""}<${link.href}|View LogRocket session>`
  );
  return url.href;
};

/** Record requests that the page makes with XMLHttpRequest. */
export const observeRequests = ({
  isOwn,
  isRecording,
  network,
  sessionURL,
  shouldAugmentNPS,
  shouldCloneResponse,
  shouldParseXHRBlob,
  signal,
}: XhrOptions) => {
  const Original = window.XMLHttpRequest;
  let count = 0;

  const readBody = (request: XMLHttpRequest): Item => {
    try {
      switch (request.responseType) {
        case "":
        case "text": {
          return request.responseText;
        }
        case "json": {
          const { response }: { response: Item } = request;
          return shouldCloneResponse ? structuredClone(response) : response;
        }
        case "document": {
          return request.responseXML;
        }
        default: {
          return shouldParseXHRBlob ? inspect(request.response) : binaryNotice;
        }
      }
    } catch {
      return accessNotice;
    }
  };
  const respond = async (call: Call) => {
    const { headers: _headers, id, method, responseHeaders, url } = call;
    const isOffline = call.status === 0 && !navigator.onLine;
    let { body } = call;
    if (shouldParseXHRBlob && body instanceof Blob) {
      const text = await body.text();
      body = guarded((): Item => JSON.parse(text)) ?? body;
    }
    network.addResponse(id, {
      body,
      headers: responseHeaders,
      method,
      status: isOffline ? statuses.offline : call.status,
      url,
    });
  };
  const finish = (call: Call | undefined) => {
    if (
      call?.isDone &&
      call.isSent &&
      !signal.aborted &&
      !network.isIgnored(call.id)
    ) {
      call.isDone = false;
      void respond(call);
    }
  };
  const Recorded = class XMLHttpRequest extends Original {
    #call: Call | undefined;
    #id: string | undefined;

    constructor() {
      super();
      if (signal.aborted || !isRecording()) {
        return;
      }
      count += 1;
      this.#id = `xhr-${count}`;
      this.addEventListener("readystatechange", () => {
        const call = this.#call;
        if (this.readyState !== Original.DONE || !call) {
          return;
        }
        if (signal.aborted || network.isIgnored(call.id)) {
          return;
        }
        call.responseHeaders = readHeaders(this.getAllResponseHeaders());
        call.body = readBody(this);
        call.status = this.status;
        call.isDone = true;
      });
      for (const type of ["abort", "timeout"] as const) {
        this.addEventListener(type, () => {
          if (this.#call) {
            this.#call.status =
              type === "abort" ? statuses.aborted : statuses.timeout;
          }
        });
      }
      this.addEventListener("loadend", () => finish(this.#call));
    }

    override open(
      method: string,
      url: string | URL,
      isAsync = true,
      username?: string | null,
      password?: string | null
    ) {
      let address = String(url);
      const session = sessionURL();
      if (shouldAugmentNPS && session && surveyAnswers.test(address)) {
        address = guarded(() => linkSession(address, session)) ?? address;
      }
      super.open(method, address, isAsync, username, password);
      this.#call =
        this.#id === undefined || isOwn(address)
          ? undefined
          : {
              base: document.baseURI,
              headers: {},
              id: this.#id,
              isDone: false,
              isSent: false,
              method: method.toUpperCase(),
              responseHeaders: {},
              status: 0,
              url: address,
            };
    }

    override send(body?: Document | XMLHttpRequestBodyInit | null) {
      const call = this.#call;
      if (call) {
        call.start = performance.now();
      }
      super.send(body);
      if (!call || signal.aborted) {
        return;
      }
      const { base, headers, id, method, start, url } = call;
      const initiatorType = "XHR";
      guarded(() => {
        network.addRequest(
          id,
          { body: inspect(body), headers, initiatorType, method, url },
          base
        );
        network.startRequest(id, {
          base,
          initiator: initiatorType,
          start,
          url,
        });
      });
      call.isSent = true;
      finish(call);
    }

    override setRequestHeader(name: string, value: string) {
      super.setRequestHeader(name, value);
      const headers = this.#call?.headers;
      if (headers) {
        const known = headers[name];
        headers[name] = isString(known) ? `${known}, ${value}` : value;
      }
    }
  };
  // SAFETY: The recorder's own requests look for the native class under this name.
  const nativeWindow = window as Window & NativeWindow;
  const restores = [
    exposeGlobal(nativeWindow, "_lrXMLHttpRequest", Original),
    exposeGlobal(window, "XMLHttpRequest", Recorded),
  ];
  signal.addEventListener(
    "abort",
    () => {
      for (const restore of restores) {
        restore();
      }
    },
    { once: true }
  );
};
