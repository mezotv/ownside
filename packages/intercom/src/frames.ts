import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { build } from "./build.js";

/** Host of the page that Intercom puts around content from elsewhere. */
export const frameOrigin = "https://intercom-sheets.com";
export const frameSource = () =>
  `${frameOrigin}/sheets_proxy?cross_origin_isolated=${window.crossOriginIsolated}&overflowHidden=true&v=${build}`;

/** Read a message from content in a frame. */
export const sheetMessage = (value: MessageEvent["data"]) => {
  // SAFETY: A frame message is a structured clone. Each member is checked below.
  const sheet = fieldsOf(fieldsOf(value as Fields).intercomSheet);
  return { payload: fieldsOf(sheet.payload), type: textOf(sheet.type) };
};

/** Whether a message comes from a frame, or from a page inside it. */
export const isFrom = (
  { contentWindow }: HTMLIFrameElement,
  source: MessageEventSource | null
) =>
  contentWindow !== null &&
  (source === contentWindow ||
    // SAFETY: Other sources, such as a port, have no parent.
    (source as Window | null)?.parent === contentWindow);
