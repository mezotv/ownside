import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { accountDocument, accountMarkup } from "@ownside/widget/markup";
import { safeLink } from "@ownside/widget/urls";

import type { Context } from "./context.js";
import { createDropdown } from "./dropdown.js";
import {
  createLibrary,
  readCategory,
  readHome,
  readResults,
} from "./help-data.js";
import type { HelpHome, HelpItem, HelpResults } from "./help-data.js";
import { articleTarget } from "./help-target.js";
import type { HelpTarget } from "./help-target.js";
import { icon, iconButton, textButton } from "./icons.js";
import { helpLabel, helpLabels } from "./kb-labels.js";
import type { Part } from "./redraw.js";
import { second } from "./wire.js";

const searchDelay = second / 2;
const emphasis = /<\/?em>/u;

type Content =
  | { category: HelpItem; kind: "category" }
  | { html: string; kind: "article"; title: string }
  | { kind: "failed"; missing: boolean }
  | { kind: "home" }
  | { kind: "loading" }
  | { kind: "results"; results: HelpResults };

const languageOf = (locale: string) => {
  const { english, language } = helpLabels.get(locale) ?? {};
  if (!language) {
    return locale;
  }
  return locale === "en" ? "English" : `${language} (${english})`;
};
/** Matches arrive between tags. They are drawn as marks, never as markup. */
const marked = (text: string, className: string) =>
  element(
    "span",
    { class: className },
    ...text
      .split(emphasis)
      .map((part, index) =>
        part
          ? element("span", { class: index % 2 ? "fc-match" : "" }, part)
          : null
      )
  );
const plural = (
  count: number,
  one: string,
  many: string,
  name: "article" | "folder"
) => {
  if (!count) {
    return null;
  }
  const node = element("span", { class: "fc-count" }, icon(name, 12));
  // The number and the word are separate texts when there are several.
  node.append(
    ...(count === 1
      ? [`1 ${one}`]
      : [String(count), document.createTextNode(` ${many}`)])
  );
  return node;
};
const picture = (item: HelpItem) => {
  if (item.kind === "article") {
    return element(
      "span",
      { class: "fc-tile fc-outline" },
      icon("article", 20)
    );
  }
  const node = element("span", { class: "fc-tile" });
  node.append(accountMarkup(item.icon));
  return node;
};

/** The help center of the account. */
export const createHelp = (
  context: Context
): Part & { open: (target: HelpTarget) => void } => {
  const library = createLibrary(() => context.api);
  let home: HelpHome | undefined;
  let chosen: string | undefined;
  let query = "";
  let place: HelpTarget | undefined;
  let parent: HelpTarget | undefined;
  let content: Content = { kind: "loading" };
  let turn = 0;
  let cancelSearch: (() => void) | undefined;
  let changed = true;
  const locale = () => chosen ?? home?.locale ?? "en";
  const text = (name: Parameters<typeof helpLabel>[0]) =>
    helpLabel(name, locale());

  const search = element("input", { class: "fc-help-search", type: "text" });
  const bar = element("div", { class: "fc-help-bar" });
  const body = element("div", { class: "fc-help-body" });
  const node = element("div", { class: "fc-help" }, bar, body);

  const show = (next: Content) => {
    content = next;
    changed = true;
    context.render();
  };
  /** Load a page, unless the visitor moves on before it arrives. */
  const load = async (work: () => Promise<Content>) => {
    turn += 1;
    const own = turn;
    show({ kind: "loading" });
    const next = await work();
    if (own === turn && !context.lifetime.aborted) {
      show(next);
    }
  };
  const goHome = () => {
    place = undefined;
    query = "";
    search.value = "";
    void load(async () => {
      const { data, ok } = await library.home(chosen);
      if (!ok) {
        return { kind: "failed", missing: false };
      }
      home = readHome(data);
      return { kind: "home" };
    });
  };
  const goSearch = () => {
    void load(async () => {
      const { data, ok } = await library.search(query, chosen);
      return ok
        ? { kind: "results", results: readResults(data) }
        : { kind: "failed", missing: false };
    });
  };
  const open = (target: HelpTarget) => {
    place = target;
    void load(async () => {
      if (!home) {
        const { data, ok } = await library.home(chosen);
        home = ok ? readHome(data) : undefined;
      }
      if (target.kind === "category") {
        const { data, ok } = await library.category(target.id, chosen);
        const category = ok ? readCategory(data, locale()) : undefined;
        return category
          ? { category, kind: "category" }
          : { kind: "failed", missing: false };
      }
      const { content: page, details } = await library.article(
        target.id,
        locale()
      );
      if (!page.ok) {
        return { kind: "failed", missing: page.status === 404 };
      }
      const above = details.data.parent_category_id;
      parent = above ? { id: String(above), kind: "category" } : undefined;
      return {
        html: page.text,
        kind: "article",
        title: textOf(details.data.name) ?? "",
      };
    });
  };
  const reload = () => {
    if (place) {
      open(place);
    } else if (query) {
      goSearch();
    } else {
      goHome();
    }
  };
  const back = () => {
    if (place?.kind === "article" && query) {
      place = undefined;
      goSearch();
    } else if (place?.kind === "article" && parent) {
      open(parent);
    } else {
      goHome();
    }
  };
  search.addEventListener("input", () => {
    query = search.value.trim();
    cancelSearch?.();
    if (query) {
      place = undefined;
      cancelSearch = later(context.lifetime, searchDelay, goSearch);
    } else {
      goHome();
    }
  });

  const follow = (event: MouseEvent, link: HTMLAnchorElement) => {
    if (!safeLink(link.href)) {
      event.preventDefault();
      return;
    }
    const inside = event.metaKey
      ? undefined
      : articleTarget(link.href, context.state.settings?.knowledgeBase?.url);
    if (inside) {
      event.preventDefault();
      open(inside);
    } else if (!link.closest('[data-ignore-link-trap="true"]')) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  };
  const drawArticle = (html: string, title: string) => {
    const frame = element("iframe", {
      class: "fc-article",
      // Without scripts, the page can show itself and open links, nothing else.
      sandbox: "allow-same-origin allow-popups allow-popups-to-escape-sandbox",
      title,
    });
    frame.srcdoc = accountDocument(html);
    frame.addEventListener("load", () => {
      frame.contentDocument?.addEventListener("click", (event) => {
        // Nodes of the frame have their own classes, so the name tells them apart.
        // SAFETY: Every target of a click in a document is a node with these members.
        const target = event.target as Element | null;
        const link = target?.closest?.("a");
        if (link?.href) {
          follow(event, link);
        }
      });
    });
    return frame;
  };

  const rowOf = (item: HelpItem) => {
    const inside = item.kind !== "link";
    const row = element(
      inside ? "button" : "a",
      inside
        ? { class: "fc-help-row", type: "button" }
        : {
            class: "fc-help-row",
            href: item.url,
            rel: "noopener noreferrer",
            target: "_blank",
          },
      picture(item),
      element(
        "span",
        { class: "fc-help-text" },
        element(
          "span",
          { class: "fc-help-name" },
          marked(item.name, ""),
          inside ? null : icon("external", 12)
        ),
        item.categories || item.articles
          ? element(
              "span",
              { class: "fc-counts" },
              plural(item.categories, "category", "categories", "folder"),
              plural(item.articles, "article", "articles", "article")
            )
          : null,
        item.description && item.kind !== "category"
          ? marked(item.description, "fc-help-about")
          : null
      )
    );
    if (inside) {
      row.addEventListener("click", () =>
        open({
          id: item.id,
          kind: item.kind === "article" ? "article" : "category",
        })
      );
    }
    return row;
  };
  const rowsOf = (items: readonly HelpItem[]): Child[] =>
    items.flatMap((item, index) => {
      if (item.kind === "section") {
        return [
          element("hr"),
          element("div", { class: "fc-help-section" }, item.name),
          ...rowsOf(item.items),
        ];
      }
      const before = items[index - 1];
      const starts = item.kind === "link" && before && before.kind !== "link";
      return [starts ? element("hr") : null, rowOf(item)];
    });
  const more = (results: HelpResults) => {
    const { next } = results;
    if (!next) {
      return null;
    }
    const end = element("div", { class: "fc-help-end" });
    const watcher = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) {
          return;
        }
        watcher.disconnect();
        const own = turn;
        void (async () => {
          const { data, ok } = await library.search(query, chosen, next);
          if (ok && own === turn && !context.lifetime.aborted) {
            const added = readResults(data);
            show({
              kind: "results",
              results: { ...added, items: [...results.items, ...added.items] },
            });
          }
        })();
      },
      { root: body }
    );
    watcher.observe(end);
    return end;
  };
  const problem = (missing: boolean) => {
    const article = place?.kind === "article";
    const [title, message, button] = article
      ? [
          text(missing ? "missingTitle" : "failedTitle"),
          text(missing ? "missing" : "failed"),
          text("reload"),
        ]
      : [
          "Page not loaded",
          "This page did not open. Try again in a moment.",
          "Try again",
        ];
    return element(
      "div",
      { class: "fc-help-problem" },
      element("strong", {}, title),
      element("p", {}, message),
      missing ? null : textButton(button, "fc-start", reload)
    );
  };
  const drawBody = (): Child[] => {
    switch (content.kind) {
      case "article": {
        return [drawArticle(content.html, content.title)];
      }
      case "category": {
        const { description, items } = content.category;
        return [
          description
            ? element("div", { class: "fc-help-intro" }, description)
            : null,
          ...rowsOf(items),
        ];
      }
      case "failed": {
        return [problem(content.missing)];
      }
      case "home": {
        return rowsOf(home?.items ?? []);
      }
      case "results": {
        const { results } = content;
        return [
          element(
            "div",
            { class: "fc-help-section" },
            text(results.items.length ? "results" : "nothing")
          ),
          ...results.items.map(rowOf),
          more(results),
        ];
      }
      default: {
        return ["", "", ""].map(() => element("div", { class: "fc-skeleton" }));
      }
    }
  };
  const backButton = (name: "back" | "closeBanner") =>
    iconButton({
      label: "Back",
      name,
      onClick: back,
      size: 14,
      title: "Close",
    });
  const drawBar = () => {
    const article = place?.kind === "article";
    const searching = !place && query !== "";
    const title = place
      ? content.kind === "category" && content.category.name
      : home?.name;
    const languages = home?.locales ?? [];
    const language =
      languages.length > 1
        ? createDropdown({
            className: "fc-language",
            entries: languages.map((value) => ({
              label: languageOf(value),
              value,
            })),
            label: "Select language",
            name: "chevron",
            onChange({ value }) {
              chosen = value;
              reload();
            },
            text: helpLabels.get(locale())?.language ?? locale(),
            title: "Select language",
          }).node
        : null;
    search.placeholder = text("search");
    search.setAttribute("aria-label", text("search"));
    const field = element(
      "span",
      { class: "fc-search-box" },
      icon("search", 16),
      search
    );
    if (article) {
      return [
        element("div", { class: "fc-help-line" }, backButton("back"), language),
      ];
    }
    if (searching) {
      return [
        element(
          "div",
          { class: "fc-help-line" },
          backButton("closeBanner"),
          field,
          language
        ),
      ];
    }
    return [
      field,
      element(
        "div",
        { class: "fc-help-line" },
        place ? backButton("back") : null,
        element("span", { class: "fc-help-title" }, title || ""),
        language
      ),
    ];
  };
  const redrawAll = () => {
    const focused = search.matches(":focus");
    const bars = drawBar();
    bar.replaceChildren(...bars);
    if (focused && search.isConnected) {
      search.focus({ preventScroll: true });
    }
    body.classList.toggle("fc-flush", content.kind === "article");
    body.replaceChildren(
      ...drawBody().filter((child) => child !== null && child !== undefined)
    );
  };
  return {
    draw() {
      const { page } = context.state;
      const shown = page.name === "help";
      node.hidden = !shown;
      if (shown && !home && !place && turn === 0) {
        goHome();
      }
      if (shown && changed) {
        changed = false;
        redrawAll();
      }
    },
    node,
    open(target) {
      context.state.page = { name: "help" };
      open(target);
    },
  };
};
