import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isText, parseFields, textOf } from "@ownside/core/values";

import type { Cookies } from "./cookies.js";
import type { ElementRule } from "./selectors.js";
import type { Settings } from "./settings.js";
import { createId } from "./text.js";

/** The names of the messages between a page and the frames in it. */
export const names = {
  clicked: "apt-msg-element-clicked",
  drop: "apt-msg-remove-element-handlers",
  elementRect: "apt-msg-element-rect",
  elementRectAtTop: "apt-msg-element-rect-parent",
  exists: "elementExist",
  existsAnswer: "elementExistResult",
  features: "textFeatureMatches",
  findParent: "find_nearest_registered_parent_iframe",
  findParentAnswer: "nearest_registered_parent_iframe_response",
  findTop: "discoverTopWindowPath",
  findTopAnswer: "discoverTopWindowPathResponse",
  lead: "lead",
  locate: "apt-msg-get-element-location",
  properties: "syncTrackingPropertiesMetaData",
  register: "register",
  resolve: "resolveClickProperties",
  resolveAnswer: "resolvedClickPropertiesResponse",
  rules: "registerFeatureRules",
  settings: "sendSdkConfigToIframe",
  text: "getElementText",
  textAnswer: "fetchElementTextResponse",
  track: "track",
  unregister: "pxUnregister",
  watch: "apt-msg-add-handler-show-next-step",
} as const;

export interface FrameMessage {
  content: Fields;
  /** The ID of the copy in a frame that the message is from or for. */
  frame: string;
  request: string;
  type: string;
}
export interface ReceivedMessage extends FrameMessage {
  origin: string;
  source: Window;
}
export const createMessageId = () => createId("frame");

/** Send a message to a copy of PX in another window. */
export const post = (
  target: Window,
  { content, frame, request, type }: FrameMessage,
  origin: string
) =>
  target.postMessage(
    JSON.stringify(
      Object.fromEntries<Value>([
        ["aptrinsicEventType", type],
        ["content", content],
        ["aptrinsicIframeId", frame],
        ["aptrinsicRequestId", request],
      ])
    ),
    origin
  );

export interface FrameContext {
  cookies: Cookies;
  settings: Settings;
  signal: AbortSignal;
}
const hostOf = (address: string) =>
  address.replace(/^https?:\/\//u, "").split("/", 1)[0];
/** Whether another window belongs to the same site, or to one that the page allows. */
const isTrusted = (origin: string, { cookies, settings }: FrameContext) => {
  if (!URL.canParse(origin)) {
    return false;
  }
  const { host, hostname } = new URL(origin);
  const trusted = settings.text("trustedOrigin");
  if (trusted && hostOf(trusted) !== host) {
    return false;
  }
  if (
    hostname === window.location.hostname ||
    settings.is("allowCrossDomain")
  ) {
    return true;
  }
  const domain = cookies.domain.replace(/^\./u, "");
  return hostname === domain || hostname.endsWith(`.${domain}`);
};
/** Receive the messages of other copies. */
export const receive = (
  context: FrameContext,
  onMessage: (message: ReceivedMessage) => void
) =>
  window.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent<string>) => {
      const fields =
        isText(data) && data.startsWith("{") ? parseFields(data) : undefined;
      const type = textOf(fields?.aptrinsicEventType);
      if (!fields || !type || !source || !isTrusted(origin, context)) {
        return;
      }
      onMessage({
        content: fieldsOf(fields.content),
        frame: String(fields.aptrinsicIframeId ?? ""),
        origin,
        request: String(fields.aptrinsicRequestId ?? ""),
        // SAFETY: Only windows post to a page that has no workers or ports for PX.
        source: source as Window,
        type,
      });
    },
    { signal: context.signal }
  );

/** Whether a window is in a frame of this page, at any depth. */
export const isBelow = (source: Window) => {
  let current = source;
  while (current.parent && current.parent !== current) {
    current = current.parent;
    if (current === window) {
      return true;
    }
  }
  return false;
};
/** Whether PX runs in a frame and works for a copy in a page around it. */
export const isInFrame = (settings: Settings) => {
  if (window.parent === window || !window.parent) {
    return false;
  }
  const asTop = settings.get("actAsTopWindow");
  return asTop === undefined || asTop === null
    ? settings.is("iframeModeEnabled")
    : !asTop;
};

/** An element rule as the messages write it. */
export const selectorOf = ({ selector, text }: ElementRule): Fields =>
  Object.fromEntries<Value>([
    ["matchCssSelector", selector !== undefined],
    ["cssSelector", selector ?? ""],
    ["matchTextRule", text !== undefined],
    ["textRuleOperator", text?.operator ?? null],
    ["textRuleValues", text ? [text.value] : null],
  ]);
