import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import { openPost } from "./kc-community.js";
import { entryOf } from "./kc-content.js";
import type { Stage } from "./kc-stage.js";
import { openTab } from "./kc-stage.js";

const engagementTypes = new Set<Value>([
  "IN_APP_CAROUSEL",
  "IN_APP_DIALOG",
  "IN_APP_GUIDE",
  "IN_APP_SURVEY",
]);
/** What the community calls the types of the content hub. */
const postTypes = new Map([
  ["discussion", "conversation"],
  ["ideation", "idea"],
]);
const textsOf = (value: Value) => textOf(value) ?? "";
const firstOf = (...values: Value[]) => {
  const found = values.find((value) => value !== undefined && value !== null);
  return found ? String(found) : "";
};
const kindOf = (source: Value) => {
  switch (source) {
    case "community": {
      return "community";
    }
    case "px_native":
    case undefined: {
      return "entry";
    }
    default: {
      return "external";
    }
  }
};
const idOf = ({ id, item }: Fields) => {
  const { apt_id: engagement, id: own, private_id: hidden } = fieldsOf(item);
  return firstOf(hidden, own, engagement) || textsOf(id);
};
const addressOf = ({ item, url }: Fields) =>
  textsOf(fieldsOf(item).content_url) || textsOf(url);

/** A result of the content hub, with the facts that open it again later. */
export const resultOf = (hit: Fields): Fields =>
  Object.fromEntries([
    ["id", firstOf(hit.id, hit.apt_id)],
    ["url", hit.content_url ?? hit.url],
    ["source", hit.source],
    ["title", hit.title],
    ["item", hit],
  ]);
const facts = [
  "gs_data_source",
  "content_type",
  "content_url",
  "id",
  "private_id",
  "apt_id",
  "type",
  "likes",
  "title",
];
/** What the list of recent content keeps of a result. */
export const keptOf = (result: Fields): Fields => {
  const item = fieldsOf(result.item);
  const { gs_data_source: source } = item;
  const title = result.title ?? item.title ?? "";
  return Object.fromEntries([
    ["id", idOf(result)],
    ["type", kindOf(source || result.source)],
    ["title", title],
    [
      "detail",
      Object.fromEntries([
        ["id", result.id],
        ["url", addressOf(result)],
        ["source", result.source],
        ["title", title],
        ["item", Object.fromEntries(facts.map((name) => [name, item[name]]))],
      ]),
    ],
  ]);
};
const openTabOf = (result: Fields, near: Element) => {
  const address = addressOf(result);
  const isSafe = /^https?:\/\//iu.test(address);
  if (isSafe) {
    openTab(address, near);
  }
  return isSafe;
};
const openCommunity = (result: Fields, stage: Stage) => {
  const { content_type: type, likes = 0 } = fieldsOf(result.item);
  const id = idOf(result);
  if (!id || !type) {
    return false;
  }
  const post = {
    id,
    title: result.title,
    totalLikes: likes,
    type: postTypes.get(textsOf(type)) ?? type,
    url: addressOf(result),
    userRegistered: false,
  };
  openPost(post, "", stage);
  return true;
};
const openOwn = (result: Fields, search: string, stage: Stage) => {
  const {
    apt_id: engagementId,
    content_type: contentType,
    type,
  } = fieldsOf(result.item);
  const { entries } = stage.content;
  if (engagementId && engagementTypes.has(type || contentType)) {
    const known = entries.find((entry) => entry.engagementId === engagementId);
    if (known) {
      stage.openEntry(known, { search });
    } else {
      stage.actions.openEngagement(entryOf({ engagementId }), { search });
    }
    return true;
  }
  const id = idOf(result);
  if (!id) {
    return false;
  }
  const known = entries.find(
    ({ article }) =>
      article.articleId === id || article.knowledgeBaseReferenceId === id
  );
  if (known) {
    stage.openEntry(known, { search });
  } else {
    stage.actions.openArticle(id);
  }
  return true;
};
/** Open a result where it belongs. Returns whether that was possible. */
export const openHit = (
  result: Fields,
  search: string,
  stage: Stage,
  near: Element
) => {
  const { gs_data_source: own, linkSource } = fieldsOf(result.item);
  if (linkSource === "content-link") {
    return openTabOf(result, near);
  }
  switch (own || result.source) {
    case "community": {
      return openCommunity(result, stage);
    }
    case "px_native": {
      return openOwn(result, search, stage);
    }
    case "skilljar_native": {
      return openTabOf(result, near);
    }
    default: {
      return Boolean(own) && openTabOf(result, near);
    }
  }
};
