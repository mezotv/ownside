import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";

import { labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { icon } from "./icons.js";
import { sizeText } from "./messages.js";
import type { Attachment, Message, Reference } from "./messages.js";

const heading = /^#{1,6}\s+(?<text>.+)$/gmu;
/** Text of a message, as nodes. Markup of the service passes an allowlist. */
export const bodyOf = ({ body, html, markdown }: Message) => {
  if (html) {
    return renderContent({ images: true, type: "html", value: html });
  }
  return markdown
    ? renderContent({
        type: "markdown",
        value: body
          .replaceAll("**", "\u0000")
          .replaceAll(heading, (_line, text: string) =>
            text.includes("\u0000") ? text : `\u0000${text}\u0000`
          )
          .replaceAll("\u0000", "**"),
      })
    : renderContent({ type: "text", value: body });
};

const imageType = /^image\/(?:gif|jpe?g|png|webp)$/u;
export const attachmentNode = (file: Attachment) => {
  const { address, mime, name, progress, size } = file;
  if (address && imageType.test(mime)) {
    return element(
      "a",
      {
        "aria-label": name,
        class: "fc-image",
        href: address,
        rel: "noopener noreferrer",
        target: "_blank",
      },
      element("img", { alt: name, src: address })
    );
  }
  const bar =
    progress === undefined || address
      ? null
      : element("progress", { "aria-label": name, max: 1, value: progress });
  return element(
    "a",
    {
      class: "fc-file",
      download: name,
      href: address || undefined,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    element("span", { class: "fc-file-icon" }, icon("file", 18)),
    element(
      "span",
      { class: "fc-file-text" },
      element("span", { class: "fc-file-name" }, name),
      bar ??
        (size === undefined
          ? null
          : element("span", { class: "fc-file-size" }, sizeText(size)))
    ),
    address
      ? element("span", { class: "fc-download" }, icon("download", 24))
      : null
  );
};

export const formNode = ({ form = [] }: Message) =>
  element(
    "div",
    { class: "fc-answers" },
    ...form.map(({ label, value }) =>
      element(
        "div",
        {},
        element("div", { class: "fc-answer-label" }, label),
        value ? element("div", {}, value) : null
      )
    )
  );

export const referenceNodes = (
  context: Context,
  references: readonly Reference[]
): Child[] => {
  if (!references.length) {
    return [];
  }
  return [
    element("span", { class: "fc-more" }, labelsOf(context).readMore),
    ...references.map(({ report, title, url }) => {
      const link = element(
        "a",
        {
          class: "fc-reference",
          "data-source": true,
          href: url,
          rel: "noopener noreferrer",
          target: "_blank",
        },
        icon("book", 22),
        element("span", { class: "fc-reference-title" }, title)
      );
      link.addEventListener("click", () =>
        context.reports.add("knowledge_base_article_clicked", report)
      );
      return link;
    }),
  ];
};
