import type { Fields } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";

import type { Form, TeaserData } from "./data.js";
import { paintRich, renderRich } from "./rich.js";
import { styles } from "./styles.js";
import {
  box,
  formTheme,
  paint,
  paintBorder,
  paintPicture,
  paintShadow,
  size,
  teaserTheme,
} from "./theme.js";

interface TeaserOptions {
  onDismiss: () => void;
  onOpen: () => void;
  signal: AbortSignal;
}

const layer = 90_000;
const gap = 16;

const paintFace = (face: HTMLElement, theme: Fields, { type }: TeaserData) => {
  const length = isNumber(theme.size)
    ? `${theme.size - (type === "CORNER" ? 0 : gap)}px`
    : size(theme.size);
  paint(face, {
    "background-color": theme.backgroundColor,
    height: type === "RECTANGLE" ? undefined : length,
    "min-height": type === "RECTANGLE" ? "50px" : undefined,
    width: length,
  });
  paintBorder(face, theme);
  paintPicture(face, theme.backgroundImage);
};

/** The small button that opens a form, before or after the form itself. */
export const createTeaser = (
  form: Form,
  teaser: TeaserData,
  { onDismiss, onOpen, signal }: TeaserOptions
) => {
  const { data, direction, id, type } = teaser;
  const theme = teaserTheme(type, data.styling);
  const host = createHost({
    id: `klaviyo-teaser-${id}`,
    styles,
    zIndex: layer,
  });
  const name = `kl-teaser-${id}`;
  host.element.classList.add(name);
  const colors = formTheme(form);
  const words = element(
    "div",
    { class: "rich" },
    renderRich(
      textOf(data.content) ?? textOf(fieldsOf(data.content).html) ?? "",
      colors
    )
  );
  paintRich(words, colors);
  const face = element(
    "div",
    { class: "face", role: "button", tabindex: 0 },
    words
  );
  paintFace(face, theme, teaser);
  face.addEventListener("click", onOpen);
  face.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen();
    }
  });
  const node = element(
    "div",
    {
      class: `teaser ${name}`,
      "data-direction": direction,
      "data-shape": type,
    },
    face
  );
  paint(node, { margin: box(theme.margin) });
  paintShadow(node, theme.dropShadow);
  if (data.showDismissButton === true) {
    const cross = fieldsOf(theme.dismissButtonStyles);
    const close = iconButton("close", "Close teaser", "cross");
    close.removeAttribute("title");
    paint(close, {
      "background-color": cross.backgroundColor,
      color: cross.xColor,
      height: size(cross.size),
      width: size(cross.size),
    });
    close.addEventListener("click", onDismiss);
    node.append(close);
  }
  host.root.append(node);
  signal.addEventListener("abort", host.dispose, { once: true });
  return { focus: () => face.focus({ preventScroll: true }) };
};
