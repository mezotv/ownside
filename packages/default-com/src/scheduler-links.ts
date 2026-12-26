import { randomId } from "@ownside/core/crypto";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AttributionKeeper } from "./attribution.js";
import { parseUrl } from "./protocol.js";
import type { HandoffConfig, SchedulerLook } from "./settings.js";

const closeMark = "__default_scheduler_close__";
const longestDelay = 300;

/** Schedulers open only from Default's own hosts. */
export const schedulerUrl = (
  address: string,
  reject?: (reason: string) => void
) => {
  const url = parseUrl(address);
  if (url?.protocol === "https:" && url.hostname.endsWith(".default.com")) {
    return url;
  }
  const isPreview = url && /(?:^|\.)vercel\.app$/u.test(url.hostname);
  if (address) {
    reject?.(isPreview ? "vercel_host_rejected" : "scheduler_host_rejected");
  }
  return null;
};

interface FrameLook {
  background?: SchedulerLook["background"] | undefined;
  isInline?: boolean;
  theme?: SchedulerLook["theme"] | undefined;
}
/** The address of a scheduler inside a frame, with a new ID for its messages. */
export const embedAddress = (
  address: URL | string,
  attribution: AttributionKeeper,
  { background, isInline = false, theme }: FrameLook = {}
) => {
  const url = new URL(address);
  url.pathname = url.pathname.replace(/^\/book\//u, "/embed/");
  url.searchParams.set("embed", "true");
  attribution.decorate(url);
  if (isInline) {
    url.searchParams.set("embed_layout", "inline");
  }
  if (theme) {
    url.searchParams.set("theme", theme);
  }
  if (background === "transparent") {
    url.searchParams.set("embed_background", background);
  } else if (background) {
    url.searchParams.delete("embed_background");
  }
  return url;
};
export const withMount = (url: URL) => {
  url.searchParams.set("pixelMountId", randomId());
  return url.href;
};
/** Names the scheduler in an address, such as `/embed/organisation/event/host`. */
export const schedulerParts = (address: string) => {
  const [kind, organisation, event] =
    parseUrl(address)?.pathname.split("/").filter(Boolean) ?? [];
  return (kind === "book" || kind === "embed") && organisation && event
    ? {
        bookingParam: decodeURIComponent(event),
        orgSlug: decodeURIComponent(organisation),
      }
    : undefined;
};

/** Read a link that an account entered. It may lack its protocol. */
const accountLink = (value: Value) => {
  const text = textOf(value)?.trim();
  if (!text || text === "undefined" || text === "null") {
    return;
  }
  const link = /^[a-z][\d+.a-z-]*:/iu.test(text) ? text : `https://${text}`;
  return /^https?:$/u.test(parseUrl(link)?.protocol ?? "") ? link : undefined;
};
/** Messages are plain text. Tags from the account's editor are dropped. */
const accountText = (value: Value) => {
  const text = textOf(value)
    ?.replaceAll(/<(?:"[^"]*"|'[^']*'|[^"'>])*>/gu, "")
    .trim();
  return text && text !== "undefined" && text !== "null" ? text : undefined;
};
export const parseConfig = (value: Value): HandoffConfig | undefined => {
  const {
    hideClose,
    messageOnNotBooked,
    redirectOnBooked,
    redirectOnBookedDelaySeconds,
    redirectOnNotBooked,
  } = fieldsOf(value);
  const config: HandoffConfig = {};
  const booked = accountLink(redirectOnBooked);
  if (booked) {
    const delay = Number(redirectOnBookedDelaySeconds ?? 10);
    config.redirectOnBooked = booked;
    if (Number.isFinite(delay)) {
      config.redirectOnBookedDelaySeconds = Math.min(
        longestDelay,
        Math.max(0, Math.floor(delay))
      );
    }
  }
  const notBooked = accountLink(redirectOnNotBooked);
  if (notBooked) {
    config.redirectOnNotBooked = notBooked;
  }
  const message = accountText(messageOnNotBooked);
  if (message) {
    config.messageOnNotBooked = message;
  }
  if (hideClose === true) {
    config.hideClose = true;
  }
  return Object.keys(config).length > 0 ? config : undefined;
};

/** Read the message with which a scheduler asks to be closed. */
export const parseClose = (data: Value) => {
  if (isText(data)) {
    const [mark, link] = data.split(":re:", 2);
    return mark === closeMark && link !== undefined
      ? {
          link:
            data.slice(`${closeMark}:re:`.length).replace(/^null$/u, "") ||
            undefined,
          mountId: undefined,
        }
      : undefined;
  }
  const { mountId, redirectUrl, source } = fieldsOf(data);
  return source === closeMark &&
    isText(mountId) &&
    mountId &&
    (redirectUrl === null || isText(redirectUrl))
    ? { link: redirectUrl || undefined, mountId }
    : undefined;
};

const isSecure = (url: URL) =>
  url.protocol === "https:" ||
  (url.protocol === "http:" &&
    ["0.0.0.0", "127.0.0.1", "[::1]", "localhost"].includes(url.hostname));
/** Follow a redirect that Default's answer names. */
export const redirectTo = (address: string) => {
  const url = parseUrl(address);
  if (!url || !isSecure(url)) {
    return false;
  }
  location.href = url.href;
  return true;
};
/** Links that a scheduler sends must match the account's links or this page. */
export const closeLink = (
  address: string,
  config: HandoffConfig | undefined
) => {
  const url = parseUrl(address);
  const isConfigured = [
    config?.redirectOnBooked,
    config?.redirectOnNotBooked,
  ].some((link) => link && url && parseUrl(link)?.href === url.href);
  const isHere =
    url !== null &&
    isSecure(url) &&
    url.origin === location.origin &&
    url.pathname === location.pathname &&
    url.search === location.search;
  return url && (isConfigured || isHere) ? url.href : undefined;
};

export interface Handoff {
  config: HandoffConfig | undefined;
  /** Open the scheduler on another page of the site instead. */
  landing: string | undefined;
  minutes: number | undefined;
  signature: string | undefined;
  url: string;
}
export interface Destination {
  /** The page that the visitor goes to. */
  redirect?: string;
  scheduler?: Handoff;
}
/** Read what the account's workflow wants to happen after a submission. */
export const parseHandoff = (workflow: Value): Destination => {
  const { handoff } = fieldsOf(workflow);
  if (!isFields(handoff)) {
    return {};
  }
  const { type, url } = handoff;
  if (type === "redirect" && isText(url) && url) {
    return { redirect: url };
  }
  const { schedulerUrl: address } = handoff;
  if (type !== "display_scheduler" || !isText(address) || !address) {
    return {};
  }
  const scheduler = {
    config: parseConfig(handoff),
    landing: textOf(handoff.redirectToSchedulerUrl)?.trim() || undefined,
    minutes:
      isNumber(handoff.timeout) && handoff.timeout > 0
        ? handoff.timeout
        : undefined,
    signature: textOf(handoff.signature) || undefined,
    url: address,
  };
  return { scheduler };
};
/** The ID of the workflow run that produced an answer. */
export const executionOf = (workflow: Value) => {
  const { executionStatus, handoff } = fieldsOf(workflow);
  const { executionId, schedulerUrl: address, type } = fieldsOf(handoff);
  const query =
    type === "display_scheduler"
      ? parseUrl(textOf(address) ?? "")?.searchParams
      : undefined;
  return (
    textOf(fieldsOf(executionStatus).id) ||
    (type === "display_scheduler" && textOf(executionId)) ||
    query?.get("workflowExecutionId") ||
    query?.get("workflow_execution_id") ||
    undefined
  );
};
export type SchedulerPayload = Fields;
