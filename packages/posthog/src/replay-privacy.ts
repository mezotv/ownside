import type {
  NetworkRequestRecord,
  SessionRecordingOptions,
} from "./options.js";
import { hasSensitiveNumber } from "./sensitive-text.js";
import { parseUrl } from "./urls.js";
import { leadingNumber, listOf, textsOf } from "./values.js";
import type { Value } from "./values.js";

const secretHeaders = new Set([
  "authorization",
  "cookie",
  "forwarded",
  "proxy-authorization",
  "remote-addr",
  "set-cookie",
  "x-api-key",
  "x-csrf-token",
  "x-csrftoken",
  "x-forwarded-for",
  "x-real-ip",
  "x-xsrf-token",
]);
const secretHeaderParts =
  /api[-_]?key|auth|cookie|credential|csrf|passwd|password|secret|session|token|xsrf/u;
const secretBodyParts = [
  "password",
  "secret",
  "passwd",
  "api_key",
  "apikey",
  "auth",
  "credentials",
  "mysql_pwd",
  "privatekey",
  "private_key",
  "token",
];
const deniedHosts = [
  ".lr-ingest.io",
  ".ingest.sentry.io",
  ".clarity.ms",
  "google-analytics.com",
  "analytics.google.com",
  "nr-data.net",
  "datadoghq.com",
  "datadoghq.eu",
  "ddog-gov.com",
  "segment.io",
  "rudderstack.com",
  "amplitude.com",
  "mixpanel.com",
  "hotjar.com",
  "hotjar.io",
  "fullstory.com",
];
export const largestBody = 1_000_000;

export type Side = "Request" | "Response";
type Body = string | null | undefined;

export const hideSecretHeaders = (headers: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => {
      const lower = name.toLowerCase();
      const secret = secretHeaders.has(lower) || secretHeaderParts.test(lower);
      return [name, secret ? "redacted" : value];
    })
  );

/** Keep a body out of the recording when it looks like it holds a secret. */
export const hideSecretBody = (body: Body, side: Side): Body => {
  if (!body) {
    return body;
  }
  if (hasSensitiveNumber(body)) {
    return `[SessionRecording] ${side} body redacted`;
  }
  const lower = body.toLowerCase();
  const found = secretBodyParts.find((part) => lower.includes(part));
  return found
    ? `[SessionRecording] ${side} body redacted as might contain: ${found}`
    : body;
};
export const limitBody = (
  body: Body,
  side: Side,
  headers: Record<string, string> | undefined
): Body => {
  if (!body) {
    return body;
  }
  const size =
    Math.trunc(leadingNumber(headers?.["content-length"] ?? "")) ||
    new Blob([body]).size;
  return size > largestBody
    ? `[SessionRecording] ${side} body too large to record (${size} bytes)`
    : body;
};
/** Name the host when its bodies must not be recorded. */
export const deniedHost = (url: string) => {
  const host = parseUrl(url)?.hostname.toLowerCase();
  return host && deniedHosts.some((suffix) => host.endsWith(suffix))
    ? host
    : undefined;
};

const binaryTypes = [
  "image/",
  "video/",
  "audio/",
  "font/",
  "application/octet-stream",
  "application/pdf",
  "application/zip",
  "application/wasm",
];
export interface PayloadRule {
  request: boolean | string[];
  response: boolean | string[];
}
const side = (value: Value) =>
  Array.isArray(value) ? textsOf(value) : Boolean(value);
/** Read a setting that is a flag, a list of content types, or one of each per direction. */
export const payloadRule = (given: Value): PayloadRule | undefined => {
  if (!given) {
    return;
  }
  if (given === true || Array.isArray(given)) {
    return { request: side(given), response: side(given) };
  }
  // SAFETY: Settings and options hold a flag, a list or this record here.
  const { request, response } = given as { request?: Value; response?: Value };
  return { request: side(request), response: side(response) };
};
export const recordsBody = (
  rule: boolean | string[],
  type: string | null | undefined,
  url: string
) => {
  const content = type?.toLowerCase() ?? "";
  if (
    !rule ||
    url.startsWith("blob:") ||
    binaryTypes.some((binary) => content.includes(binary))
  ) {
    return false;
  }
  return (
    rule === true || listOf(rule).some((kind) => content.includes(String(kind)))
  );
};

/** The page's own filter for requests, whichever option it uses. */
export const requestMask = ({
  maskCapturedNetworkRequestFn: mask,
  maskNetworkRequestFn: rename,
}: SessionRecordingOptions): SessionRecordingOptions["maskCapturedNetworkRequestFn"] => {
  if (mask || !rename) {
    return mask;
  }
  return (request: NetworkRequestRecord) => {
    const renamed = rename({ url: request.name });
    if (!renamed && request.isInitial) {
      return;
    }
    const shown = { ...request, name: renamed?.url ?? "" };
    if (renamed?.url === undefined) {
      Reflect.deleteProperty(shown, "name");
    }
    return shown;
  };
};
