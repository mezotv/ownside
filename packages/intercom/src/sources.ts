import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { blocksHtml } from "./blocks.js";
import { idOf, rowsOf } from "./data.js";
import type { Metrics } from "./metrics.js";

const kinds = ["inline-source-link", "inline-citation"] as const;
const linksToSources = kinds.map((kind) => `a.${kind}`).join(",");
const articleTypes = new Set(["1", "article", "article_content"]);

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");
const decoded = (url: string) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};

/** Source of an answer that a link in its text refers to. */
const sourceOf = (part: Fields, link: HTMLElement) => {
  const sources = rowsOf(part.sources);
  const article = link.dataset.articleId;
  const isArticle = articleTypes.has(link.dataset.entityType ?? "");
  const known =
    article && isArticle
      ? sources.find(
          ({ id, type }) => type === "article" && idOf(id) === article
        )
      : undefined;
  const href = decoded(link.getAttribute("href") ?? "");
  return (
    known ??
    sources.find(({ url }) => url && decoded(textOf(url) ?? "") === href)
  );
};

/** Name the source of an answer on the links that refer to it. */
export const nameSources = (part: Fields, html: string) => {
  if (!rowsOf(part.sources).length) {
    return html;
  }
  const { body } = parse(html);
  for (const link of body.querySelectorAll<HTMLElement>(linksToSources)) {
    const title = textOf(sourceOf(part, link)?.title);
    if (title) {
      link.setAttribute("title", title);
    }
  }
  return body.innerHTML;
};

/** Report a click on a link to a source of an answer. */
export const reportSource = (
  metrics: Metrics,
  conversation: Fields,
  part: Fields,
  href: string
) => {
  if (!rowsOf(part.sources).length) {
    return;
  }
  const link = [
    ...parse(blocksHtml(part.blocks)).querySelectorAll<HTMLElement>(
      linksToSources
    ),
  ].find((item) => item.getAttribute("href") === href);
  if (!link) {
    return;
  }
  const source = fieldsOf(sourceOf(part, link));
  const direct = link.classList.contains(kinds[0]);
  const id = idOf(conversation.id);
  metrics.add(
    [
      "clicked",
      "ai_answer_inline_sources",
      `conversation:${id}`,
      "existing_conversation",
    ],
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    {
      conversationId: id,
      sourceId: source.id,
      sourceType: source.type,
      sourceUrl: source.url ?? href,
      citationType: direct ? kinds[0] : kinds[1],
      clickTarget: direct ? "link" : "tooltip",
    }
  );
};
