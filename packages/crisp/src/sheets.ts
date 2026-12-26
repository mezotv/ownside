import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";

import { originalImage } from "./images.js";
import type { CrispLabels } from "./labels.js";
import type { Animation, Article, Helpdesk } from "./lookups.js";

const button = (label: string, className: string, onSelect: () => void) => {
  const node = element("button", { class: className, type: "button" }, label);
  node.addEventListener("click", onSelect);
  return node;
};
const searchForm = (
  label: string,
  submitLabel: string,
  onSearch: (query: string) => void,
  live: boolean
) => {
  const input = element("input", {
    "aria-label": label,
    placeholder: label,
    type: "search",
  });
  const form = element(
    "form",
    { class: "field", role: "search" },
    input,
    live
      ? undefined
      : element("button", { class: "primary", type: "submit" }, submitLabel)
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(timer);
    onSearch(input.value.trim());
  });
  if (live) {
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => onSearch(input.value.trim()), 100);
    });
  }
  return { form, input };
};

export interface SheetHost {
  back: () => void;
  labels: CrispLabels;
  locale: () => string;
  show: (...content: Node[]) => void;
}

/** Search and read help center articles. */
export const createHelpdeskSheet = (
  host: SheetHost,
  helpdesk: Helpdesk,
  site: () => string | undefined,
  /** Start with the categories instead of the most read articles. */
  startsDeep: () => boolean
) => {
  const { labels } = host;
  let request = 0;
  const showArticle = (article: Pick<Article, "locale" | "slug" | "title">) => {
    const base = site();
    if (base) {
      const url = `${base}${article.locale}/article/${article.slug}/reader/compact/`;
      host.show(
        element("strong", {}, article.title),
        element("iframe", {
          sandbox:
            "allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox",
          src: url,
          title: article.title || labels.article,
        })
      );
    }
  };
  const open = () => {
    const results = element("div", { "aria-live": "polite", class: "actions" });
    const hints = element("datalist", { id: "ownside-crisp-suggestions" });
    let active = 0;
    const mark = (step: number) => {
      const items = [...results.querySelectorAll("button")];
      active = items.length ? (active + step + items.length) % items.length : 0;
      for (const [index, item] of items.entries()) {
        item.setAttribute("aria-current", String(index === active));
      }
      if (step) {
        items[active]?.scrollIntoView({ block: "nearest" });
      }
      return items[active];
    };
    const draw = (articles: Article[]) => {
      active = 0;
      results.replaceChildren(
        ...(articles.length
          ? articles.map((article) =>
              button(article.title, "secondary", () => showArticle(article))
            )
          : [element("p", {}, labels.helpdeskEmpty)])
      );
      mark(0);
    };
    const suggest = async (part: string) => {
      const words = await helpdesk.suggest(host.locale(), part);
      hints.replaceChildren(
        ...words.map((value) => element("option", { value }))
      );
    };
    const search = async (query: string) => {
      request += 1;
      const current = request;
      const part = query.split(" ").at(-1) ?? "";
      if (part.length >= 2) {
        suggest(part);
      }
      const articles = await helpdesk.search(host.locale(), query);
      if (current === request) {
        draw(articles);
        if (query) {
          setTimeout(() => {
            if (current === request) {
              helpdesk.report(articles[0]?.locale ?? host.locale(), query);
            }
          }, 1000);
        }
      }
    };
    const browse = async () => {
      const categories = startsDeep()
        ? await helpdesk.categories(host.locale())
        : [];
      if (request) {
        return;
      }
      if (!categories.length) {
        await search("");
        return;
      }
      results.replaceChildren(
        ...categories.map(({ id, name }) =>
          button(name, "secondary", async () => {
            draw(await helpdesk.list(host.locale(), id));
          })
        )
      );
    };
    request = 0;
    const { form, input } = searchForm(
      labels.helpdesk,
      labels.search,
      search,
      true
    );
    input.setAttribute("list", hints.id);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        mark(0)?.click();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        mark(event.key === "ArrowDown" ? 1 : -1);
      }
    });
    host.show(form, hints, results);
    browse();
  };
  return { open, showArticle };
};

/** Find and send an animated picture. */
export const openGifSheet = (
  host: SheetHost,
  list: (query: string) => Promise<Animation[]>,
  onChoose: (animation: Animation) => void
) => {
  const results = element("div", { class: "actions" });
  let request = 0;
  const search = async (query: string) => {
    request += 1;
    const current = request;
    const animations = await list(query);
    if (current !== request) {
      return;
    }
    results.replaceChildren(
      ...animations.map((animation) => {
        const node = button("", "secondary", () => onChoose(animation));
        node.setAttribute("aria-label", host.labels.gif);
        node.append(
          element("img", {
            alt: "",
            height: 90,
            loading: "lazy",
            src: originalImage(animation.url),
          })
        );
        return node;
      })
    );
  };
  const { form } = searchForm(
    host.labels.gif,
    host.labels.search,
    search,
    true
  );
  host.show(form, results);
  search("");
};

/** Ask the website's assistant a question. */
export const createAnswerSheet = (
  host: SheetHost,
  ask: (query: string) => string,
  recent: { read: () => string[]; write: (queries: string[]) => void }
) => {
  const { labels } = host;
  let id = "";
  let query = "";
  let text = "";
  const answer = element("div", { "aria-live": "polite", class: "bubble" });
  const sources = element("div", { class: "actions" });
  const draw = () =>
    answer.replaceChildren(renderContent({ type: "markdown", value: text }));
  const submit = (next: string) => {
    query = next;
    text = "";
    sources.replaceChildren();
    answer.replaceChildren(query ? labels.connecting : "");
    id = query ? ask(query) : "";
  };
  return {
    open() {
      const { form, input } = searchForm(
        labels.answerFrom,
        labels.search,
        submit,
        false
      );
      const earlier = recent.read().map((item) =>
        button(item, "secondary", () => {
          input.value = item;
          submit(item);
        })
      );
      host.show(
        form,
        element("div", { class: "actions" }, ...earlier),
        answer,
        sources
      );
    },
    /** Add one part while the assistant is still writing. */
    partial(data: Fields, chunk: string) {
      if (data.id === id) {
        text += chunk;
        draw();
      }
    },
    processed(data: Fields, result: string | undefined) {
      if (data.id !== id) {
        return;
      }
      text = result ?? labels.uploadFailed;
      if (result === "") {
        text = labels.helpdeskEmpty;
      }
      draw();
      if (query && result !== undefined) {
        const known = recent.read().filter((item) => item !== query);
        recent.write([query, ...known].slice(0, 3));
      }
    },
    sources(data: Fields, links: Fields[]) {
      if (data.id !== id) {
        return;
      }
      sources.replaceChildren(
        ...links.flatMap((link) => {
          const href = textOf(link.url);
          return href
            ? [
                element(
                  "a",
                  { href, rel: "noopener noreferrer", target: "_blank" },
                  textOf(link.title) ?? href
                ),
              ]
            : [];
        })
      );
    },
  };
};

/** A small game for visitors who wait: press the dot before it moves. */
export const openGame = (host: SheetHost) => {
  let score = 0;
  const result = element("p", { role: "status" }, "0");
  const target = element("button", {
    "aria-label": host.labels.game,
    class: "primary",
    type: "button",
  });
  target.textContent = "●";
  target.style.position = "relative";
  const move = () => {
    target.style.insetInlineStart = `${Math.random() * 80}%`;
    target.style.top = `${Math.random() * 260}px`;
  };
  target.addEventListener("click", () => {
    score += 1;
    result.textContent = String(score);
    move();
  });
  host.show(result, target);
};

/** Show a page that a choice points to. */
export const openFrame = (host: SheetHost, url: string, title: string) =>
  host.show(
    element("iframe", {
      sandbox: "allow-scripts allow-same-origin allow-popups allow-forms",
      src: url,
      title,
    })
  );

export type HelpdeskSheet = ReturnType<typeof createHelpdeskSheet>;
