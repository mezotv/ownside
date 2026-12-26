import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { valueAt } from "./data.js";
import { offerHead } from "./offers.js";
import { selectAll } from "./selectors.js";
import { isPageSurface } from "./surfaces.js";

export const pageScope = "__view__";
const base = "https://ns.adobe.com/personalization/";
/** Kinds of content that a proposition can hold. */
export const schemas = {
  contentCard: `${base}message/content-card`,
  defaultContent: `${base}default-content-item`,
  domAction: `${base}dom-action`,
  eventHistory: `${base}eventHistoryOperation`,
  html: `${base}html-content-item`,
  inApp: `${base}message/in-app`,
  json: `${base}json-content-item`,
  redirect: `${base}redirect-item`,
  ruleset: `${base}ruleset-item`,
};

export type ScopeType = "page" | "proposition" | "view";
export interface Item {
  /** The data after adjustments, or undefined when the item has none. */
  data: Fields | undefined;
  id: string;
  label: string | undefined;
  original: Fields;
  proposition: Proposition;
  schema: string | undefined;
}
export interface Proposition {
  id: string;
  /** Read the items. Adjustments can depend on the current page. */
  items: () => Item[];
  /** The part that events report. */
  notification: Fields;
  payload: Fields;
  scope: string | undefined;
  scopeType: ScopeType;
  /** Another message is already shown, so this one is only reported. */
  suppressed: boolean;
  /** Whether results given to the page include it. */
  visible: boolean;
}

/** Correct two kinds of offers that Target addresses in its own way. */
const adjust = (data: Fields): Fields => {
  const adjusted = { ...data };
  const { content, selector } = data;
  if (
    isText(content) &&
    content.trim() &&
    isText(selector) &&
    selectAll(selector)[0]?.tagName === "HEAD"
  ) {
    adjusted["content"] = offerHead(content);
    adjusted["type"] = "appendHtml";
  }
  if (adjusted["type"] === "customCode" && selector === "BODY > *:eq(0)") {
    adjusted["selector"] = "BODY";
  }
  return adjusted;
};

const scopeTypeOf = (scope: string | undefined, payload: Fields): ScopeType => {
  if (scope === pageScope || isPageSurface(scope)) {
    return "page";
  }
  return valueAt(payload, "scopeDetails.characteristics.scopeType") === "view"
    ? "view"
    : "proposition";
};

export const createProposition = (
  payload: Fields,
  { suppressed = false, visible = true } = {}
): Proposition => {
  const { id, scope, scopeDetails } = payload;
  const name = textOf(scope);
  const proposition: Proposition = {
    id: String(id),
    items: () =>
      listOf(payload["items"])
        .filter(isFields)
        .map((original) => ({
          data: isFields(original["data"])
            ? adjust(original["data"])
            : undefined,
          id: String(original["id"]),
          label: textOf(fieldsOf(original["characteristics"])["trackingLabel"]),
          original,
          proposition,
          schema: textOf(original["schema"]),
        })),
    notification: { id, scope, scopeDetails },
    payload,
    scope: name,
    scopeType: scopeTypeOf(name, payload),
    suppressed,
    visible,
  };
  return proposition;
};
