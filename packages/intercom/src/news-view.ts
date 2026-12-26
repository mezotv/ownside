import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { authorName, idOf, reactionsOf, rowsOf, secondsOf } from "./data.js";
import type { Services } from "./services.js";
import { content, heading, reactions, row } from "./ui.js";

const day = (value: Fields[string]) => {
  const time = secondsOf(value) ?? Date.parse(textOf(value) ?? "");
  return Number.isFinite(time)
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(time)
    : "";
};

export const drawNews = ({ data, labels, navigate }: Services) =>
  data.news.length
    ? data.news.map((item) =>
        row(textOf(item.title) ?? "", textOf(item.description), () =>
          navigate({ id: idOf(item.id), listed: true, view: "news-item" })
        )
      )
    : [element("p", {}, labels.empty)];

/** Reactions belong to an item that the page asked for, not to one from the list. */
export const drawNewsItem = (
  { session }: Services,
  item: Fields,
  listed: boolean
) => {
  const cover = textOf(item.cover_image_url);
  const { choices, selected } = reactionsOf(item.reactions_reply);
  return [
    heading(textOf(item.title) ?? ""),
    element(
      "p",
      { class: "powered" },
      [
        authorName(fieldsOf(item.author)),
        day(item.published_at),
        ...rowsOf(item.labels).map((label) => textOf(label.name)),
      ]
        .filter(Boolean)
        .join(" · ")
    ),
    ...(cover ? [element("img", { alt: "", src: cover, width: "100%" })] : []),
    content(item.blocks),
    ...(listed
      ? []
      : [
          reactions(choices, selected, ({ index }) => {
            void session.read(`/news/${idOf(item.id)}/react`, {
              reaction_index: index,
            });
          }),
        ]),
  ];
};
