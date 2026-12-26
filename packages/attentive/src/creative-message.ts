import { isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Steps that a creative reports to the page. */
export type CreativeAction =
  | "CLOSE"
  | "DETECT_EXIT_INTENT"
  | "EMAIL_LEAD"
  | "EXPAND"
  | "IMPRESSION"
  | "LEAD"
  | "OPEN"
  | "RESIZE_FRAME"
  | "SET_COOKIE"
  | "SHRINK";

/** A message from a creative. Members depend on the action. */
export interface CreativeMessage extends Fields {
  action: string;
  closeType?: string;
  cookieAttributes?: string[];
  cookieName?: string;
  cookieValue?: string;
  creativeId?: number | string;
  /** `DESKTOP` watches the mouse for exit intent, `ON_SITE` watches scrolling. */
  creativeType?: string;
  email?: string;
  isBubbleCreative?: boolean;
  layout?: string;
  pageType?: string;
  phone?: string;
  shouldSetViewFatigueCookie?: boolean;
  /** Styles for the frame, by DOM property name. */
  style?: Fields;
  /** Analytics tools of the page that should hear about this step. */
  thirdPartyAnalytics?: Fields;
}

const isId = (value: Value) => isNumber(value) || isText(value);

/** Accept a message only when it comes from a creative. */
export const readMessage = (data: Value): CreativeMessage | undefined => {
  const message = isFields(data) ? data.__attentive : undefined;
  if (!isFields(message)) {
    return undefined;
  }
  const { action, creativeId } = message;
  return isText(action) && isId(creativeId)
    ? { ...message, action }
    : undefined;
};
