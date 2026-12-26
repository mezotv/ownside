import { quietly } from "@ownside/core/async";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import type { Core } from "./core.js";
import { bodyOf } from "./wire.js";

export interface Article {
  id: number;
  title: string;
  body: string;
  url: string;
  author?: string | undefined;
  updated?: Date | undefined;
  attachments: { name: string; url: string }[];
}

/** Read which article of this account's help center a link leads to. */
export const articleIn = (url: string, host: string) => {
  if (!URL.canParse(url)) {
    return;
  }
  const { hostname, pathname } = new URL(url);
  const { id, locale } =
    /^\/hc\/(?:(?<locale>[\w-]+)\/)?articles\/(?<id>\d+)/u.exec(pathname)
      ?.groups ?? {};
  return id && hostname === host ? { id, locale } : undefined;
};

/** Load help center articles so that visitors can read them in the messenger. */
export const createArticles = (core: Core) => {
  const { config, signal } = core;
  const ask = async (address: string, init: RequestInit = {}) => {
    const response = await fetch(address, { ...init, signal });
    if (!response.ok) {
      throw new Error(`Zendesk answered with status ${response.status}`);
    }
    return parseFields(await bodyOf(response, signal)) ?? {};
  };
  return {
    async load(id: string, locale = core.locale()): Promise<Article> {
      const base = `https://${config.host}/api/v2/help_center/${locale}/articles/${id}`;
      const [reply, files] = await Promise.all([
        ask(`${base}.json?include=users`),
        quietly(ask(`${base}/attachments/block.json?per_page=100`)),
      ]);
      const article = fieldsOf(reply.article);
      void quietly(
        ask(`${base}/stats/view.json?origin=web_widget`, { method: "POST" })
      );
      const author = listOf(reply.users)
        .map(fieldsOf)
        .find((user) => user.id === article.author_id);
      const updated = new Date(textOf(article.updated_at) ?? "");
      return {
        attachments: listOf(files?.article_attachments)
          .map(fieldsOf)
          .map((file) => ({
            name: textOf(file.file_name) ?? "",
            url: textOf(file.content_url) ?? "",
          })),
        author: textOf(author?.name),
        body: textOf(article.body) ?? "",
        id: numberOf(article.id) ?? Number(id),
        title: textOf(article.title) ?? "",
        updated: Number.isNaN(updated.getTime()) ? undefined : updated,
        url: textOf(article.html_url) ?? "",
      };
    },
  };
};
export type Articles = ReturnType<typeof createArticles>;
