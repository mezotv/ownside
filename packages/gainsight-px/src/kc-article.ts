import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Entry } from "./kc-content.js";
import type { Finding } from "./kc-requests.js";
import type { Screen, Stage } from "./kc-stage.js";
import { accountBody, agoOf, headerOf, openTab } from "./kc-stage.js";

interface Article {
  author?: string | undefined;
  body: string;
  /** Seconds since 1970. */
  date?: Value;
  heading: string;
  link: string;
  name: string;
}
/** Articles of these providers only open on their own site. */
const remote = new Set([
  "COVEO_PROVIDER",
  "GOOGLE_SEARCH_PROVIDER",
  "SALESFORCE_ARTICLE_PROVIDER",
]);
const textsOf = (value: Value) => textOf(value) ?? "";

const contentsOf = (article: Article, stage: Stage) => {
  const { author, body, date, heading, link, name } = article;
  const { settings } = stage;
  const when = isNumber(date)
    ? `• ${agoOf(new Date(date * 1000).toISOString())}`
    : undefined;
  return [
    headerOf(stage, name, { address: link }),
    element(
      "article",
      { class: "scroll article" },
      heading ? accountBody(heading, settings) : null,
      author
        ? element(
            "div",
            { class: "by" },
            element("span", {}, author),
            when ? element("span", {}, when) : null
          )
        : null,
      accountBody(body, settings)
    ),
  ];
};
const show = (article: Article, stage: Stage) => {
  const node = element("section", { class: "screen" });
  const draw = (next: Article) =>
    node.replaceChildren(...contentsOf(next, stage));
  draw(article);
  const screen: Screen = { kind: "article", node };
  stage.push(screen);
  return draw;
};
/** Show an article whose text comes from the knowledge base. */
const load = (
  article: Article,
  id: string,
  propertyGroupId: Value,
  stage: Stage
) => {
  const draw = show(article, stage);
  const usual = stage.config.isFirst ? article.name : article.heading;
  stage.requests.article(id, propertyGroupId, usual, {
    onAnswer: (answer) => {
      const { html, title, url } = fieldsOf(answer);
      draw({
        ...article,
        body: textsOf(html),
        heading: textOf(title) || article.heading,
        link: textOf(url) || article.link,
      });
    },
  });
};

/** Show an article that the account wrote in PX. */
export const openArticle = (entry: Entry, finding: Finding, stage: Stage) => {
  const { article, name } = entry;
  stage.actions.viewArticle(entry, finding);
  show(
    {
      author: textOf(article.author),
      body: textsOf(article.bodyHtml),
      date: article.date,
      heading: textsOf(article.titleHtml),
      link: textsOf(article.linkUrl),
      name,
    },
    stage
  );
};
const isElsewhere = (provider: Value, stage: Stage) =>
  provider !== stage.config.articleProvider || remote.has(String(provider));

/** Show an article of a connected knowledge base, or open its page. */
export const openBaseArticle = (
  entry: Entry,
  finding: Finding,
  stage: Stage,
  near: Element
) => {
  const { article, id, name, recommendation } = entry;
  const link = textsOf(article.linkUrl);
  const isAway = isElsewhere(article.provider, stage);
  if (!article.isExternal) {
    stage.actions.viewArticle(entry, finding);
  } else if (isAway) {
    stage.actions.viewResult(
      { id, provider: article.provider, title: name, url: link },
      { ...finding, recommendation }
    );
  }
  if (isAway) {
    openTab(link, near);
    return;
  }
  load(
    { body: "", heading: textsOf(article.titleHtml), link, name },
    textsOf(article.knowledgeBaseReferenceId),
    article.propertyGroupId,
    stage
  );
};
/** Show an article that a search found. */
export const openResult = (
  result: Fields,
  finding: Finding,
  stage: Stage,
  near: Element
) => {
  const { html, id, propertyGroupId, provider, title, url } = result;
  const article = {
    body: textsOf(html),
    heading: textsOf(title),
    link: textsOf(url),
    name: textsOf(title),
  };
  stage.actions.viewResult(result, finding);
  if (article.body) {
    show(article, stage);
  } else if (isElsewhere(provider, stage)) {
    openTab(article.link, near);
  } else {
    load(article, textsOf(id), propertyGroupId, stage);
  }
};
