import { request } from "@ownside/core/request";

import { contentAddress, redirectAddress } from "./addresses.js";
import { isEmpty, isFilled, isHolder, isWord, present } from "./checks.js";
import type { Log } from "./log.js";
import type { OfferAction, OfferOption } from "./types.js";

/** What each change needs before it can run. */
const needs = new Map<string, "nothing" | "record" | "text">([
  ["appendHtml", "text"],
  ["customCode", "text"],
  ["insertAfter", "text"],
  ["insertBefore", "text"],
  ["move", "record"],
  ["prependHtml", "text"],
  ["rearrange", "record"],
  ["remove", "nothing"],
  ["replaceHtml", "text"],
  ["resize", "record"],
  ["setAttribute", "record"],
  ["setHtml", "text"],
  ["setImageSource", "text"],
  ["setStyle", "record"],
  ["setText", "text"],
]);
/** Actions are lists of changes. Other options hold plain content. */
export const actionsOf = ({ content, type }: OfferOption): OfferAction[] => {
  if (type !== "actions" || !Array.isArray(content)) {
    return [];
  }
  // SAFETY: Options of this type list actions. Readers check each member.
  return content as OfferAction[];
};

const clickMark = /CLKTRK#(?<id>\S+)/u;
/** Move an ID for click reports from the selector to the new element. */
const markForClicks = (action: OfferAction): OfferAction => {
  const { content, selector, type } = action;
  const id = isWord(selector) && clickMark.exec(selector)?.groups?.id;
  if (!id || !isFilled(content) || type === "customCode") {
    return action;
  }
  const { body } = new DOMParser().parseFromString(content, "text/html");
  const [first] = body.children;
  if (first) {
    first.id = id;
  }
  return {
    ...action,
    content: first ? first.outerHTML : content,
    selector: selector.replace(/CLKTRK#\S+\s/u, ""),
  };
};

const readAction = (action: OfferAction, log: Log): OfferAction[] => {
  const { content, selector, type = "" } = action;
  if (type === "redirect") {
    return isFilled(content)
      ? [{ ...action, content: redirectAddress(content) }]
      : [];
  }
  const need = needs.get(type);
  if (!need || !present(selector)) {
    return [];
  }
  const complete =
    need === "nothing" ||
    (need === "text" ? isWord(content) : isHolder(content));
  if (!complete) {
    log.debug("Action has no usable content", action);
    return [];
  }
  return [need === "text" ? markForClicks(action) : action];
};

/** Prepare one option of an answer. Options that cannot be shown give nothing. */
export const readOption = async (
  option: OfferOption,
  { log, signal, timeout }: { log: Log; signal: AbortSignal; timeout: number }
): Promise<OfferOption[]> => {
  const { content, type } = option;
  if (type === "redirect") {
    return isFilled(content)
      ? [{ ...option, content: redirectAddress(content) }]
      : [];
  }
  if (type === "actions") {
    const actions = actionsOf(option).flatMap((action) =>
      readAction(action, log)
    );
    return isEmpty(actions) ? [] : [{ ...option, content: actions }];
  }
  if (type === "dynamic") {
    const { status, text } = await request({
      method: "GET",
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      url: contentAddress(String(content)),
    });
    const found = (status >= 200 && status < 300) || status === 304;
    return found && isFilled(text) ? [{ content: text, type: "html" }] : [];
  }
  return [option];
};
