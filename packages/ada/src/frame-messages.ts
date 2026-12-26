import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

export type FrameMessage =
  | { type: "close" | "inactive" | "override" }
  | { height: number; type: "height" }
  | { action: string; type: "link"; url: string };

const closing = new Set(["POST_WIDGET_CLOSE", "integration.widget.close"]);
const heights = { largest: 10_000, smallest: 200 };

const heightOf = (value: Value | undefined): FrameMessage | undefined => {
  const height = numberOf(value);
  return height !== undefined && height > 0
    ? {
        height: Math.min(heights.largest, Math.max(heights.smallest, height)),
        type: "height",
      }
    : undefined;
};

/** Read what a widget says. Anything else that it posts is ignored. */
export const readFrameMessage = (data: Value): FrameMessage | undefined => {
  const source = isText(data) ? (parseFields(data) ?? {}) : fieldsOf(data);
  const name = textOf(source.message) ?? textOf(source.type) ?? "";
  if (closing.has(name)) {
    return { type: "close" };
  }
  switch (name) {
    case "OVERRIDE_POST_WIDGET_CLOSE": {
      return { type: "override" };
    }
    case "POST_CONTENT_CAROUSEL_LINK_CLICKED": {
      const url = textOf(source.url);
      return url
        ? { action: textOf(source.actionType) ?? "", type: "link", url }
        : undefined;
    }
    case "POST_CONTENT_HEIGHT": {
      return heightOf(source.contentMaxHeight ?? source.height);
    }
    case "POST_WIDGET_INACTIVE": {
      return { type: "inactive" };
    }
    case "integration.container.height": {
      return heightOf(fieldsOf(source.payload).height);
    }
    default: {
      return undefined;
    }
  }
};
