import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Answer, Api } from "./api.js";
import { localeIn } from "./help-target.js";

export interface HelpItem {
  articles: number;
  categories: number;
  description: string;
  icon: string;
  id: string;
  items: readonly HelpItem[];
  kind: "article" | "category" | "link" | "section";
  name: string;
  url: string;
}
export interface HelpHome {
  items: readonly HelpItem[];
  locale: string;
  locales: readonly string[];
  name: string;
}
export interface HelpResults {
  items: readonly HelpItem[];
  next?: string;
}

const kinds = new Map<Value, HelpItem["kind"]>([
  ["article", "article"],
  ["category", "category"],
  ["resource_link", "link"],
  ["section", "section"],
]);

/** Read one entry. Entries in another language are left out. */
const readItem = (value: Value, locale: string | undefined): HelpItem[] => {
  const item = fieldsOf(value);
  const kind = kinds.get(item.type);
  if (!kind) {
    return [];
  }
  const address = textOf(item.content_url) ?? "";
  const language = textOf(item.locale) ?? localeIn(address);
  if (locale && language && language !== locale) {
    return [];
  }
  return [
    {
      articles: numberOf(item.sub_articles_count) ?? 0,
      categories: numberOf(item.sub_categories_count) ?? 0,
      description: textOf(item.description) ?? "",
      icon: textOf(item.icon_svg) ?? "",
      id: String(item.id ?? ""),
      items: listOf(item.content).flatMap((child) => readItem(child, locale)),
      kind,
      name: textOf(item.name) ?? "",
      url: textOf(item.link) ?? address,
    },
  ];
};
export const readHome = (data: Fields): HelpHome => {
  const locale = textOf(data.locale) ?? textOf(data.default_locale) ?? "en";
  return {
    items: listOf(data.content).flatMap((item) => readItem(item, locale)),
    locale,
    locales: listOf(data.locales).filter(isText),
    name: textOf(data.name) ?? "",
  };
};
export const readCategory = (data: Fields, locale: string) =>
  readItem({ ...data, content_url: "", type: "category" }, locale)[0];

const leading = 35;
const excerpt = 100;
/** Cut a long text so that the first match is near the start. */
export const cutText = (text: string) => {
  const at = text.indexOf("<em>");
  if (at < leading) {
    return text;
  }
  const part = text.slice(at - leading, at + excerpt);
  return `...${part.slice(part.indexOf(" ") + 1)}`;
};
const readResult = (value: Value, kind: HelpItem["kind"]) => {
  const item = fieldsOf(value);
  const matches = fieldsOf(item._highlightResult);
  const match = (name: string) => textOf(fieldsOf(matches[name]).value);
  const text =
    kind === "article"
      ? cutText(match("text") ?? textOf(item.text) ?? "")
      : (match("description") ?? textOf(item.description) ?? "");
  return {
    item: {
      articles: 0,
      categories: 0,
      description: kind === "category" ? "" : text,
      icon: textOf(item.icon_svg) ?? "",
      id: String(item.id ?? ""),
      items: [],
      kind,
      name: match("name") ?? textOf(item.name) ?? "",
      url: textOf(item.url) ?? "",
    },
    time: numberOf(item.last_edited_at) ?? Date.now(),
  };
};
export const readResults = (data: Fields): HelpResults => {
  const next = textOf(data.next);
  return {
    items: [
      ...listOf(data.categories).map((item) => readResult(item, "category")),
      ...listOf(data.articles).map((item) => readResult(item, "article")),
      ...listOf(data.links).map((item) => readResult(item, "link")),
    ]
      .toSorted((before, after) => after.time - before.time)
      .map(({ item }) => item),
    ...(next && { next }),
  };
};

const withQuery = (
  path: string,
  values: Record<string, string | undefined>
) => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value) {
      query.set(name, value);
    }
  }
  return query.size ? `${path}?${query}` : path;
};
/** Requests for the help center. */
export const createLibrary = (api: () => Api) => {
  const cache = new Map<string, Answer>();
  const read = async (address: string) => {
    const known = cache.get(address);
    if (known) {
      return known;
    }
    const answer = await api().get(address);
    if (answer.ok) {
      cache.set(address, answer);
    }
    return answer;
  };
  return {
    async article(id: string, locale: string) {
      const path = `/knowledge-base/articles/${encodeURIComponent(id)}`;
      const [details, content] = await Promise.all([
        read(withQuery(path, { locale })),
        read(withQuery(`${path}/content`, { locale })),
      ]);
      return { content, details };
    },
    category: (id: string, locale?: string) =>
      read(
        withQuery(`/knowledge-base/categories/${encodeURIComponent(id)}`, {
          locale,
        })
      ),
    home: (locale?: string) => read(withQuery("/knowledge-base", { locale })),
    search: (query: string, locale?: string, token?: string) =>
      read(
        withQuery(`/knowledge-base/search/${encodeURIComponent(query)}`, {
          include_categories: "true",
          locale,
          token,
        })
      ),
  };
};
