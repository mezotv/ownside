import { listOf, parseFields, fieldsOf } from "@ownside/core/values";

import { isListed } from "./environment.js";
import {
  bodySize,
  bodyText,
  safeHeaders,
  selectHeaders,
  selectJson,
} from "./network-values.js";
import type { Headers } from "./network-values.js";
import type { BodyRule, CaptureRule, NetworkOptions } from "./options.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, named } from "./properties.js";
import { observeRequests } from "./request-observer.js";
import type { ObservedRequest } from "./request-observer.js";

const eventName = named("Network Request");
const defaultStatuses = "500-599";

const matchesHost = (host: string, pattern: string) => {
  const source = pattern
    .split("*")
    .map((part) => part.replaceAll(/[[\]{}()+?.\\^$|]/gu, String.raw`\$&`))
    .join(".*");
  return new RegExp(`^${source}$`, "u").test(host);
};
const matchesStatus = (status: number, ranges: string) =>
  ranges.split(",").some((range) => {
    const [first = Number.NaN, last = first] = range.split("-").map(Number);
    return status >= first && status <= last;
  });
const readAddress = (address: string) => {
  try {
    return new URL(address, location.href);
  } catch {
    return null;
  }
};

const matchesRule = (
  { hosts, methods, statusCodeRange, urls }: CaptureRule,
  { method = "", status, url }: ObservedRequest,
  { host }: URL
) =>
  (!hosts || hosts.some((pattern) => matchesHost(host, pattern))) &&
  (!urls || urls.length === 0 || isListed(url, urls)) &&
  (!methods ||
    methods.some(
      (name) => name === "*" || name.toLowerCase() === method.toLowerCase()
    )) &&
  (status === undefined ||
    matchesStatus(status, statusCodeRange || defaultStatuses));

/** The rule for a request, or nothing when the request must not be reported. */
const findRule = (
  request: ObservedRequest,
  address: URL,
  options: NetworkOptions
): CaptureRule | undefined => {
  const { captureRules, ignoreAmplitudeRequests, ignoreHosts = [] } = options;
  const { host } = address;
  const ignored =
    ignoreAmplitudeRequests === false
      ? ignoreHosts
      : [...ignoreHosts, "amplitude.com", "*.amplitude.com"];
  if (ignored.some((pattern) => matchesHost(host, pattern))) {
    return;
  }
  // Reporting a failed upload of such a report would never end.
  const isOwnReport =
    host.includes("amplitude.com") &&
    listOf(parseFields(bodyText(request.body))?.events).some(
      (event) => fieldsOf(event).event_type === eventName
    );
  if (isOwnReport) {
    return;
  }
  return (captureRules ?? [{}]).findLast((rule) =>
    matchesRule(rule, request, address)
  );
};

const pickHeaders = (
  headers: Headers | undefined,
  choice: boolean | string[] | undefined
) => {
  if (!headers || !choice) {
    return;
  }
  if (choice === true) {
    return selectHeaders(headers, safeHeaders);
  }
  return choice.length > 0 ? selectHeaders(headers, choice) : undefined;
};
const pickBody = (text: string | null, rule: BodyRule | undefined) => {
  const picked = rule && selectJson(text, rule);
  return picked && JSON.stringify(picked);
};

/** Rules with addresses do not use their hosts. */
const readRules = (options: NetworkOptions, warn: (text: string) => void) =>
  options.captureRules?.map((rule) => {
    if (!rule.urls?.length || !rule.hosts?.length) {
      return rule;
    }
    warn(
      `Found network capture rule with both urls='${JSON.stringify(rule.urls)}' and hosts='${JSON.stringify(rule.hosts)}' set. Definition of urls takes precedence over hosts, so ignoring hosts.`
    );
    return { ...rule, hosts: undefined };
  });

/** Reports failed requests of the page, or those that the capture rules select. */
export const networkPlugin = (options: NetworkOptions = {}): EventPlugin => {
  let controller = new AbortController();
  return {
    name: "@amplitude/plugin-network-capture-browser",
    setup({ loggerProvider }, client) {
      controller = new AbortController();
      const captureRules = readRules(options, (text) =>
        loggerProvider.warn(text)
      );
      const effective = {
        ...options,
        ...(captureRules && { captureRules }),
      };
      observeRequests(controller.signal, async (request) => {
        const address = readAddress(request.url);
        const rule = address && findRule(request, address, effective);
        if (!rule) {
          return;
        }
        const response = rule.responseBody?.allowlist?.length
          ? await request.readResponse()
          : null;
        client.track(
          eventName,
          labeled({
            "Completion Time": request.endTime,
            Duration: request.duration,
            "Request Body": pickBody(bodyText(request.body), rule.requestBody),
            "Request Body Size": bodySize(request.body),
            "Request Headers": pickHeaders(
              request.headers,
              rule.requestHeaders
            ),
            "Request Method": request.method,
            "Request Type": request.type,
            "Response Body": pickBody(response, rule.responseBody),
            "Response Body Size": request.responseSize,
            "Response Headers": pickHeaders(
              request.responseHeaders,
              rule.responseHeaders
            ),
            "Start Time": request.startTime,
            "Status Code": request.status,
            URL: address.origin + address.pathname,
            "URL Fragment": address.hash.replace("#", ""),
            "URL Query": address.searchParams.toString(),
          })
        );
      });
    },
    teardown: () => controller.abort(),
  };
};
