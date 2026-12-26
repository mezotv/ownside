import { element } from "@ownside/widget/dom";
import { trapFocus, rememberFocus } from "@ownside/widget/focus";
import { safeMedia } from "@ownside/widget/urls";

import { icon } from "./icons.js";
import type { ContentOf } from "./messages.js";
import { playerFor } from "./players.js";
import { action } from "./ui.js";
import type { Ui } from "./ui.js";

interface Picture {
  alt: string;
  name?: string | undefined;
  url: string;
}

/** The pictures with an address that a link can take. */
export const picturesIn = ({ engine }: Ui): Picture[] =>
  engine.context.transcript.all.flatMap(({ content }) => {
    if (content.type !== "picture" && content.type !== "downloadable") {
      return [];
    }
    const url = safeMedia(content.url);
    if (!url) {
      return [];
    }
    if (content.type === "picture") {
      return [{ alt: content.altText, url }];
    }
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    return isImage(content)
      ? [{ alt: content.name, name: content.name, url }]
      : [];
  });

/** Show a picture over the chat, with buttons for the other pictures. */
export const openLightbox = (ui: Ui, address: string) => {
  const { root, scope, text } = ui;
  const url = safeMedia(address);
  if (!url) {
    return;
  }
  const pictures = picturesIn(ui);
  let index = Math.max(
    0,
    pictures.findIndex((picture) => picture.url === url)
  );
  const restore = rememberFocus();
  const image = element("img", { class: "lightbox-image" });
  const download = element(
    "a",
    {
      "aria-label": text("DOWNLOAD_IMAGE"),
      class: "round",
      rel: "noopener noreferrer",
      target: "_blank",
    },
    icon("download")
  );
  const node = element("div", {
    "aria-label": text("IMAGE_LIGHTBOX"),
    "aria-modal": "true",
    class: "lightbox",
    role: "dialog",
  });
  const show = (step: number) => {
    index = (index + step + pictures.length) % pictures.length;
    const picture = pictures[index] ?? { alt: "", url };
    image.alt = picture.alt;
    image.src = picture.url;
    download.href = picture.url;
    download.download = picture.name ?? "";
  };
  const steps =
    pictures.length > 1
      ? [
          action({
            className: "round",
            icon: "back",
            label: text("PREVIOUS_IMAGE"),
            onClick: () => show(-1),
          }),
          action({
            className: "round",
            icon: "forward",
            label: text("NEXT_IMAGE"),
            onClick: () => show(1),
          }),
        ]
      : [];
  const closeButton = action({
    className: "round",
    icon: "close",
    label: text("CLOSE_IMAGE"),
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    onClick: () => close(),
  });
  node.append(
    element("div", { class: "lightbox-bar" }, download, closeButton),
    image,
    element("div", { class: "lightbox-steps" }, ...steps)
  );
  node.addEventListener("click", (event) => {
    if (event.target === node) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      close();
    }
  });
  node.addEventListener("keydown", (event) => {
    const moves = new Map([
      ["ArrowLeft", -1],
      ["ArrowRight", 1],
    ]);
    const step = moves.get(event.key);
    if (event.key === "Escape") {
      event.stopPropagation();
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      close();
    } else if (step && steps.length > 0) {
      show(step);
    }
  });
  const release = trapFocus(node);
  const close = scope.add(() => {
    release();
    node.remove();
    restore();
  });
  show(0);
  root.append(node);
  closeButton.focus();
};

export const isImage = ({ mimeType, name }: ContentOf<"downloadable">) =>
  mimeType?.startsWith("image/") ??
  /\.(?:gif|heic|heif|jpe?g|png|webp)$/iu.test(name);

export const renderPicture = (ui: Ui, picture: Picture) => {
  const { text } = ui;
  const image = element("img", {
    alt: picture.alt,
    class: "picture waiting",
    src: picture.url,
  });
  image.addEventListener("load", () => image.classList.remove("waiting"));
  const button = action(
    {
      className: "picture-button",
      label: picture.alt
        ? `${text("OPEN_IMAGE")}: ${picture.alt}`
        : text("OPEN_IMAGE"),
      onClick: () => openLightbox(ui, picture.url),
    },
    image
  );
  image.addEventListener("error", () => {
    const label = text("UNABLE_TO_LOAD_IMAGE");
    button.replaceWith(
      element(
        "div",
        {
          "aria-label": picture.alt ? `${label}: ${picture.alt}` : label,
          class: "picture missing",
          role: "img",
        },
        icon("image")
      )
    );
  });
  return button;
};

export const renderFile = (ui: Ui, { name, url }: ContentOf<"downloadable">) =>
  element(
    "a",
    {
      "aria-label": ui.text("DOWNLOAD_FILE", { name }),
      class: "link file",
      download: name,
      href: url,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    element("span", {}, name),
    icon("download")
  );

export const renderVideo = (ui: Ui, { altText, url }: ContentOf<"video">) => {
  const { text } = ui;
  const label = altText || text("VIDEO");
  const group = element("div", {
    "aria-label": label,
    class: "video",
    role: "group",
  });
  const page = playerFor(url);
  if (page) {
    group.append(
      element("iframe", {
        allow: "encrypted-media; fullscreen; picture-in-picture",
        allowfullscreen: true,
        referrerpolicy: "strict-origin-when-cross-origin",
        src: page,
        title: label,
      })
    );
    return group;
  }
  const video = element("video", {
    controls: true,
    playsinline: true,
    preload: "metadata",
    src: url,
  });
  // Browsers without support for a format still get a way to the video.
  video.addEventListener("error", () => {
    group.classList.add("missing");
    group.replaceChildren(
      element("span", {}, text("VIDEO_UNAVAILABLE")),
      element(
        "a",
        {
          class: "link",
          href: url,
          rel: "noopener noreferrer",
          target: "_blank",
        },
        text("OPEN_IN_NEW_TAB")
      )
    );
  });
  group.append(video);
  return group;
};
