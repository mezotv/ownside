import { pause } from "@ownside/core/async";
import { replyText } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { isFields, parseValue } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Config } from "./config.js";
import { explain, lastParameter } from "./data.js";
import type {
  Contribution,
  RequestDraft,
  Responder,
  Undo,
} from "./extension.js";
import { allCookies, getCookie, orgCookie, logCookie } from "./jar.js";
import type { Logger } from "./logger.js";
import { isOptions } from "./options.js";
import type { Options } from "./options.js";
import type { EdgeRequest } from "./requests.js";
import { checkAnswer, createResponse, storedState } from "./response.js";
import type { HeaderReader } from "./response.js";
import { pageStore } from "./storage.js";

const crossSiteDomain = "adobedc.demdex.net";
const contentType = "text/plain; charset=UTF-8";
const retried = new Set([429, 502, 503, 504]);
const retryLimit = 3;

interface Answer {
  header: HeaderReader;
  status: number;
  text: string;
}
/** What the rest of the client does before a request and after its answer. */
export interface EdgeHooks {
  failure: Undo;
  request: (draft: RequestDraft) => Promise<void>;
  response: (
    response: Parameters<Responder>[0]
  ) => Promise<(Contribution | Contribution[])[]>;
}
export interface Callbacks {
  onFailure?: Undo[];
  onResponse?: Responder[];
}

/** Longer answers are not read. Offers of a whole page stay far below this. */
const longestAnswer = 10_000_000;
/** A data center in the path of an address. Anybody can write these cookies. */
const placeName = (text: string | null | undefined) =>
  text && /^[\w-]+$/u.test(text) ? text : "";

const retryDelay = ({ header }: Answer, attempt: number) => {
  const requested = header("Retry-After");
  if (requested) {
    const seconds = Math.trunc(Number(requested));
    return Number.isNaN(seconds)
      ? Math.max(0, Date.parse(requested) - Date.now())
      : seconds * 1000;
  }
  const target = 1000 * (attempt + 1);
  return Math.round(target * (0.7 + Math.random() * 0.6));
};

/** Combine what each feature returns. Lists are joined. */
export const combine = (contributions: Contribution[]) => {
  const result: Options = {};
  for (const contribution of contributions) {
    for (const [key, value] of Object.entries(contribution ?? {})) {
      const current = result[key];
      const earlier = Array.isArray(current) ? current : [];
      result[key] = Array.isArray(value) ? [...earlier, ...value] : value;
    }
  }
  return result;
};

/** Adobe's debugger marks the requests of a page that it validates. */
const validationToken = (signal: AbortSignal) => {
  const session = lastParameter(location.search, "adb_validation_sessionid");
  if (!session) {
    return "";
  }
  const store = pageStore("localStorage", "validation.", signal);
  let client = store.read("clientId");
  if (!client) {
    client = crypto.randomUUID();
    store.write("clientId", client);
  }
  return `&adobeAepValidationToken=${encodeURIComponent(`${session}|${client}`)}`;
};

export const createEdge = (
  config: Config,
  logger: Logger,
  signal: AbortSignal,
  hooks: EdgeHooks,
  apexDomain: string
) => {
  let crossSiteBlocked = false;
  const qualifies = (name: string) =>
    name.startsWith(orgCookie(config.orgId, "")) ||
    name === "at_qa_mode" ||
    (config.targetMigrationEnabled && name === "mbox");
  const attachCookies = (request: EdgeRequest, domain: string) => {
    const state: Fields = { cookiesEnabled: true, domain: apexDomain };
    // A first-party endpoint receives the cookies from the browser.
    if (!(apexDomain && domain.endsWith(apexDomain))) {
      const entries = [...allCookies()]
        .filter(([name]) => qualifies(name))
        .map(([key, value]) => ({ key, value }));
      if (entries.length > 0) {
        state["entries"] = entries;
      }
    }
    request.merge("meta.state", state);
  };
  const storeCookies = (response: ReturnType<typeof createResponse>) => {
    for (const { key, value, ...options } of storedState(response)) {
      signal.throwIfAborted();
      logCookie({ logger, signal }, key, value, {
        ...options,
        domain: apexDomain,
      });
    }
  };
  const addressOf = (request: EdgeRequest, domain: string) => {
    const target = placeName(getCookie("mboxEdgeCluster"));
    const hint =
      placeName(getCookie(orgCookie(config.orgId, "cluster"))) ||
      (target && `t${target}`);
    const selected = request.datastreamId ?? config.datastreamId;
    if (selected !== config.datastreamId) {
      const datastream = { original: config.datastreamId };
      request.merge("meta", { sdkConfig: { datastream } });
    }
    const base = `${config.edgeBasePath}${hint ? `/${hint}` : ""}${request.subPath}`;
    return `https://${domain}/${base}/v1/${request.action}?configId=${selected}&requestId=${request.id}${validationToken(signal)}`;
  };
  const post = async (url: string, body: string): Promise<Answer> => {
    const reply = await fetch(url, {
      body,
      cache: "no-cache",
      credentials: "include",
      headers: { "Content-Type": contentType },
      method: "POST",
      referrerPolicy: "no-referrer-when-downgrade",
      signal,
    });
    const text = await replyText(reply, longestAnswer, signal);
    signal.throwIfAborted();
    if (text === undefined) {
      throw new Error("The response is too large.");
    }
    return {
      header: (name) => reply.headers.get(name),
      status: reply.status,
      text,
    };
  };
  const transmit = async (url: string, body: string, beacon: boolean) => {
    signal.throwIfAborted();
    if (beacon) {
      if (tryBeacon(url, new Blob([body], { type: contentType }))) {
        return { header: () => null, status: 204, text: "" };
      }
      logger.info("Unable to use `sendBeacon`; falling back to `fetch`.");
    }
    return await post(url, body);
  };
  /** Send one request, again after a delay when the service is overloaded. */
  const deliver = async (request: EdgeRequest, domain: string) => {
    signal.throwIfAborted();
    const url = addressOf(request, domain);
    attachCookies(request, domain);
    const { beacon, id: requestId } = request;
    const body = JSON.stringify(request.body());
    const payload = parseValue(body);
    const known = { payload, requestId, url };
    logger.report("onBeforeNetworkRequest", {
      data: known,
      detail: [payload],
      message: `Request ${requestId}: Sending request.`,
    });
    try {
      let answer = await transmit(url, body, beacon);
      let attempt = 0;
      while (attempt < retryLimit && retried.has(answer.status)) {
        // oxlint-disable-next-line no-await-in-loop -- Each attempt waits for the one before it.
        await pause(signal, retryDelay(answer, attempt));
        attempt += 1;
        // oxlint-disable-next-line no-await-in-loop -- Each attempt waits for the one before it.
        answer = await transmit(url, body, beacon);
      }
      const parsed = answer.text ? parseValue(answer.text) : undefined;
      const shown = parsed ?? answer.text;
      logger.report("onNetworkResponse", {
        data: {
          ...known,
          body: answer.text,
          getHeader: (name: string) => answer.header(name),
          parsedBody: parsed,
          retriesAttempted: attempt,
          statusCode: answer.status,
        },
        detail: [shown],
        message: `Request ${requestId}: Received response with status code ${answer.status} and ${shown ? "response body:" : "no response body."}`,
      });
      return { ...answer, parsed };
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      logger.report("onNetworkError", {
        data: { ...known, error },
        detail: [error],
        level: "error",
        message: `Request ${requestId}: Network request failed.`,
      });
      throw explain(error, "Network request failed.");
    }
  };
  const gather = async (
    responders: Responder[],
    response: ReturnType<typeof createResponse>
  ) => {
    // A monitor can end consent while it looks at the answer.
    signal.throwIfAborted();
    storeCookies(response);
    const [shared, own] = await Promise.all([
      hooks.response(response),
      Promise.all(
        responders.map(async (respond) => {
          signal.throwIfAborted();
          return await respond(response);
        })
      ),
    ]);
    return combine(
      [...shared.flat(), ...own].filter((item) => isOptions(item))
    );
  };
  const drafting = (request: EdgeRequest, callbacks: Callbacks) => {
    const undo = [hooks.failure, ...(callbacks.onFailure ?? [])];
    // Results of the page's command win over those of the request itself.
    const early: Responder[] = [];
    const draft: RequestDraft = {
      onFailure: (task) => undo.push(task),
      onResponse: (responder) => early.push(responder),
      request,
    };
    return {
      draft,
      async fail() {
        await Promise.allSettled(undo.map(async (task) => await task()));
      },
      responders: () => [...(callbacks.onResponse ?? []), ...early],
    };
  };
  const exchange = async (request: EdgeRequest, draft: RequestDraft) => {
    await hooks.request(draft);
    const domain =
      request.thirdParty && !crossSiteBlocked
        ? crossSiteDomain
        : config.edgeDomain;
    try {
      const answer = await deliver(request, domain);
      checkAnswer(answer.status, answer.text, answer.parsed, logger);
      return answer;
    } catch (error) {
      const blocked =
        request.thirdParty &&
        !signal.aborted &&
        error instanceof Error &&
        /^(?:TypeError|NetworkError)$/u.test(error.name);
      if (!blocked) {
        throw error;
      }
      // Tracking protection often blocks this domain, so stop using it.
      crossSiteBlocked = true;
      return await deliver(request, config.edgeDomain);
    }
  };
  return {
    /** Treat a response that the site's server fetched like one of our own. */
    async accept(
      request: EdgeRequest,
      body: Fields,
      header: HeaderReader,
      callbacks: Callbacks = {}
    ) {
      const { draft, fail, responders } = drafting(request, callbacks);
      try {
        await hooks.request(draft);
        checkAnswer(200, JSON.stringify(body), body, logger);
      } catch (error) {
        await fail();
        throw error;
      }
      return await gather(responders(), createResponse(body, header, logger));
    },
    async send(request: EdgeRequest, callbacks: Callbacks = {}) {
      const { draft, fail, responders } = drafting(request, callbacks);
      let answer;
      try {
        answer = await exchange(request, draft);
      } catch (error) {
        await fail();
        throw error;
      }
      const body = isFields(answer.parsed) ? answer.parsed : {};
      return await gather(
        responders(),
        createResponse(body, answer.header, logger)
      );
    },
  };
};
export type Edge = ReturnType<typeof createEdge>;
