import { fieldsOf, isFields, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Page elements that hold a part of the messenger. */
export interface Places {
  widget?: Element | undefined;
  conversationList?: Element | undefined;
  messageLog?: Element | undefined;
  sources?: Element | undefined;
  /** Only report sources, because the page draws them itself. */
  sourcesByPage?: boolean | undefined;
}
export class RenderFailedError extends Error {
  readonly type = "RenderFailedError";
  readonly reason: string;
  // oxlint-disable-next-line unicorn/custom-error-definition -- Page code finds only the type and the reason, as with Zendesk.
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}
const names = ["widget", "conversationList", "messageLog", "sources"] as const;

const find = (target: Value | Element, name: string) => {
  if (target instanceof Element) {
    return target;
  }
  if (!isText(target) || !target) {
    throw new RenderFailedError(
      "InvalidTargetElement",
      `The target of ${name} must be an element or a CSS selector.`
    );
  }
  let found: Element | null;
  try {
    found = document.querySelector(target);
  } catch {
    throw new RenderFailedError(
      "InvalidCssSelector",
      `'${target}' is not a CSS selector.`
    );
  }
  if (!found) {
    throw new RenderFailedError(
      "TargetElementNotFound",
      `No element matches '${target}'.`
    );
  }
  return found;
};

/** Read where the page wants the messenger. Undefined means floating. */
export const placesOf = (value: Value): Places | undefined => {
  if (value === null || value === undefined) {
    return;
  }
  if (!isFields(value)) {
    throw new RenderFailedError(
      "InvalidArgument",
      "messenger.render needs an object or null."
    );
  }
  const { mode } = value;
  if (mode === "floating") {
    return;
  }
  if (mode !== "embedded") {
    throw new RenderFailedError(
      "InvalidMode",
      "The mode must be 'embedded' or 'floating'."
    );
  }
  const given = names.filter((name) => value[name] !== undefined);
  if (!given.length) {
    throw new RenderFailedError(
      "MissingEmbeddedConfiguration",
      `Embedded mode needs one of ${names.join(", ")}.`
    );
  }
  if (value.widget !== undefined && given.length > 1) {
    throw new RenderFailedError(
      "InvalidConfiguration",
      "The widget cannot be combined with single parts."
    );
  }
  const places: Places = {};
  for (const name of given) {
    const part: Fields = fieldsOf(value[name]);
    if (name === "sources" && part.eventOnly === true) {
      places.sourcesByPage = true;
    } else {
      places[name] = find(part.targetElement, name);
    }
  }
  return places;
};
