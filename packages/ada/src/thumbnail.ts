import { element } from "@ownside/widget/dom";

import type { Attachment } from "./state.js";

/** The picture of a file. Something else takes its place when the browser cannot show it. */
export const thumbnailOf = (
  { preview, url }: Attachment,
  other: () => Element
) => {
  if (!preview) {
    return other();
  }
  const image = element("img", { alt: "", src: url ?? preview });
  image.addEventListener("error", () => image.replaceWith(other()), {
    once: true,
  });
  return image;
};
