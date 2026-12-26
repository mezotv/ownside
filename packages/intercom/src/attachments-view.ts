import { numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeLink, safeMedia } from "@ownside/widget/urls";

import { rowsOf } from "./data.js";
import type { Services } from "./services.js";
import { heading } from "./ui.js";

type Kind = "attachment" | "image" | "video";
const kindOf = (file: Fields): Kind => {
  const type = (textOf(file.content_type) ?? "").toLowerCase();
  if (type.startsWith("image/")) {
    return "image";
  }
  return type.startsWith("video/") ? "video" : "attachment";
};
/** Files of a conversation that have an address. */
export const filesOf = (answer: Fields | undefined) =>
  rowsOf(answer?.media).filter((file) => file.id && textOf(file.url));

const downloadOf = (address: string) =>
  `${address}${address.includes("?") ? "&" : "?"}download=1`;

/** Images and other files that were sent in a conversation. */
export const drawAttachments = async (
  { labels, metrics, session }: Services,
  id: string
) => {
  const answer = await session.read(`/conversations/${id}/media`);
  const files = filesOf(answer);
  const count = (kind: Kind) =>
    files.filter((file) => kindOf(file) === kind).length;
  const outcome = files.length ? "content" : "empty";
  metrics.add(
    ["viewed", "media_gallery", "messenger", "in_conversation"],
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    {
      conversation_id: id,
      outcome: answer ? outcome : "error",
      item_count: files.length,
      image_count: count("image"),
      video_count: count("video"),
      attachment_count: count("attachment"),
    }
  );
  const images = files
    .filter((file) => kindOf(file) === "image")
    .flatMap((file) => {
      const src = safeMedia(textOf(file.url) ?? "");
      return src
        ? [
            element(
              "a",
              { href: src, rel: "noopener noreferrer", target: "_blank" },
              element("img", {
                alt: textOf(file.name) ?? "",
                height: numberOf(file.height),
                loading: "lazy",
                src,
                width: numberOf(file.width),
              })
            ),
          ]
        : [];
    });
  const others = files
    .filter((file) => kindOf(file) !== "image")
    .flatMap((file) => {
      const href = safeLink(downloadOf(textOf(file.url) ?? ""));
      return href
        ? [
            element(
              "a",
              {
                class: "row",
                href,
                rel: "noopener noreferrer",
                target: "_blank",
              },
              textOf(file.name) ?? labels.attachments
            ),
          ]
        : [];
    });
  return [
    ...(images.length
      ? [
          heading(labels.images),
          element("div", { class: "gallery" }, ...images),
        ]
      : []),
    ...(others.length ? [heading(labels.files), ...others] : []),
    ...(files.length ? [] : [element("p", {}, labels.empty)]),
  ];
};
