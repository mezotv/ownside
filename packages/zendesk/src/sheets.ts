import { element } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";
import { safeLink } from "@ownside/widget/urls";

import type { Article } from "./articles.js";
import type { ZendeskLabels } from "./labels.js";
import type { Reference } from "./records.js";
import type { PreConversation } from "./state.js";
import type { TicketForm } from "./tickets.js";

const linkTo = (label: string, url: string) =>
  element(
    "a",
    { href: url, rel: "noopener noreferrer", target: "_blank" },
    label
  );

export const drawArticle = (
  article: Article,
  labels: ZendeskLabels,
  locale: string,
  onOpen: () => void
) => {
  const link = linkTo(labels.openArticle, article.url);
  link.addEventListener("click", onOpen);
  const date = article.updated?.toLocaleDateString(locale);
  return element(
    "article",
    {},
    element("h3", {}, article.title),
    element(
      "p",
      { class: "detail" },
      [article.author, date && labels.articleUpdated(date)]
        .filter(Boolean)
        .join(" · ")
    ),
    renderContent({ images: true, type: "html", value: article.body }),
    ...article.attachments.map(({ name, url }) =>
      element("p", {}, linkTo(name, url))
    ),
    element("p", {}, link)
  );
};

export const drawSources = (references: readonly Reference[], title: string) =>
  element(
    "div",
    {},
    element("h3", {}, title),
    element(
      "div",
      { class: "choices" },
      ...references.map(({ title: name, url }) =>
        url && safeLink(url) ? linkTo(name, url) : element("span", {}, name)
      )
    )
  );

export const drawForms = (
  forms: readonly TicketForm[],
  title: string,
  onSelect: (form: TicketForm) => void
) =>
  element(
    "div",
    {},
    element("h3", {}, title),
    element(
      "div",
      { class: "choices" },
      ...forms.map((form) => {
        const button = element("button", { type: "button" }, form.name);
        button.addEventListener("click", () => onSelect(form));
        return button;
      })
    )
  );

/** What visitors see before their first message, when the page asks for it. */
export const drawGreeting = (
  { icon, prompts, subtitle, title }: PreConversation,
  onPrompt: (text: string) => void
) =>
  element(
    "div",
    { class: "greeting" },
    icon ? element("img", { alt: "", src: icon }) : null,
    element("h3", {}, title),
    element("p", {}, subtitle),
    element(
      "div",
      { class: "choices" },
      ...prompts.map((prompt) => {
        const button = element("button", { type: "button" }, prompt);
        button.addEventListener("click", () => onPrompt(prompt));
        return button;
      })
    )
  );
