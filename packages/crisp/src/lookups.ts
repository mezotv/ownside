import { isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Wire } from "./wire.js";

/** Ask the relay a question and wait for the reply with the same ID. */
export const createLookups = (wire: Wire) => {
  const cache = new Map<string, Fields>();
  const waiting = new Map<string, (reply: Fields) => void>();
  const attached = new Set<string>();
  let last = 0;
  return (name: string, reply: string, body: Fields, cached = true) => {
    const key = `${name}${JSON.stringify(body)}`;
    const known = cache.get(key);
    if (known) {
      return Promise.resolve(known);
    }
    if (!attached.has(reply)) {
      attached.add(reply);
      wire.socket.on(reply, (data) => {
        const id = String(data.id);
        waiting.get(id)?.(data);
        waiting.delete(id);
      });
    }
    last = Math.max(last + 1, Date.now());
    const id = last;
    const { promise, resolve } = Promise.withResolvers<Fields>();
    waiting.set(String(id), (data) => {
      if (cached) {
        cache.set(key, data);
      }
      resolve(data);
    });
    wire.socket.emit(name, { from: "visitor", id, ...body });
    return promise;
  };
};
export type Lookups = ReturnType<typeof createLookups>;

export interface Article {
  locale: string;
  slug: string;
  title: string;
  category?: string;
}
const parseArticles = (value: Value): Article[] =>
  listOf(value).flatMap((item) => {
    const article = isFields(item) ? item : {};
    const slug = textOf(article.slug);
    const title = textOf(article.title);
    const category = textOf(article.category);
    return slug && title
      ? {
          locale: textOf(article.locale) ?? "en",
          slug,
          title,
          ...(category && { category }),
        }
      : [];
  });

export const createHelpdesk = (wire: Wire, lookup: Lookups) => ({
  async categories(locale: string) {
    const reply = await lookup(
      "helpdesk:category:list",
      "helpdesk:category:listed",
      { list: { locale } }
    );
    return listOf(reply.results).flatMap((item) => {
      const category = isFields(item) ? item : {};
      const id = textOf(category.category_id) ?? textOf(category.id);
      const name = textOf(category.name);
      return id && name ? [{ id, name }] : [];
    });
  },
  async list(locale: string, category?: string, section?: string) {
    const reply = await lookup(
      "helpdesk:article:list",
      "helpdesk:article:listed",
      {
        list: {
          locale,
          ...(category && { category_id: category }),
          ...(section && { section_id: section }),
        },
      }
    );
    return parseArticles(reply.results);
  },
  /** Tell the team what visitors look for. */
  report(locale: string, query: string) {
    const text = query.trim();
    if (text) {
      wire.socket.emit("helpdesk:article:report", {
        report: { locale, query: text },
      });
    }
  },
  async search(locale: string, query: string) {
    const reply = await lookup(
      "helpdesk:article:search",
      "helpdesk:article:searched",
      { search: { locale, query } }
    );
    return parseArticles(reply.results);
  },
  async suggest(locale: string, part: string) {
    const reply = await lookup(
      "helpdesk:article:suggest",
      "helpdesk:article:suggested",
      { suggest: { locale, part } }
    );
    return listOf(reply.results).flatMap(
      (item) =>
        textOf(item) ?? (isFields(item) ? (textOf(item.title) ?? []) : [])
    );
  },
});
export type Helpdesk = ReturnType<typeof createHelpdesk>;

export interface Animation {
  type: string;
  url: string;
}
export const listAnimations = async (lookup: Lookups, query: string) => {
  const reply = await lookup("media:animation:list", "media:animation:listed", {
    list: { limit: 15, page: 1, ...(query && { query }) },
  });
  return listOf(reply.results).flatMap((item): Animation[] => {
    const animation = isFields(item) ? item : {};
    const url = textOf(animation.url);
    return url ? [{ type: textOf(animation.type) ?? "image/gif", url }] : [];
  });
};
