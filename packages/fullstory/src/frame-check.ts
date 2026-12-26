import type { FullStoryApi } from "./stub.js";
import type { View } from "./view.js";

/** Why a frame is recorded or not, in the numbers of the recording format. */
export const frameCodes = {
  added: 10,
  api: 7,
  body: 6,
  closed: 3,
  content: 8,
  facebook: 2,
  failed: 9,
  head: 5,
  recorded: 1,
  window: 4,
} as const;

/** Frames that are still being filled can be recorded a moment later. */
export const unfinished = new Set<number>([
  frameCodes.body,
  frameCodes.content,
  frameCodes.head,
]);

export type FrameWindow = View & Partial<Record<string, FullStoryApi>>;

/** The page may have a recorder of its own. Throws for frames of other origins. */
export const hasApi = (view: FrameWindow, namespace: string) =>
  Boolean(view[namespace]);

/** Whether the address belongs to this page, as far as the element tells. */
export const isOwnAddress = ({ src }: HTMLIFrameElement) =>
  !src ||
  src === "about:blank" ||
  // oxlint-disable-next-line no-script-url -- Pages can fill a frame this way, and this only reads it.
  src.startsWith("javascript:") ||
  src.startsWith(`${location.protocol}//${location.host}`);

const isVisible = (node: Node) => {
  if (node.nodeType === 3) {
    return (node.textContent ?? "").trim() !== "";
  }
  return node.nodeType === 1 && node.nodeName !== "SCRIPT";
};

/** Navigation replaces the document that the frame shows until then. */
const isLeaving = (
  { src }: HTMLIFrameElement,
  { document, location: address }: View
) =>
  src !== "" &&
  src !== "about:blank" &&
  // oxlint-disable-next-line no-script-url -- Pages can fill a frame this way, and this only reads it.
  !src.includes("javascript:") &&
  src !== address.href &&
  document.readyState === "loading";

const reasonAgainst = (
  frame: HTMLIFrameElement,
  view: FrameWindow | null,
  namespace: string
) => {
  if (frame.id === frame.name && /^fb\d{18}$/u.test(frame.id)) {
    return frameCodes.facebook;
  }
  if (!frame.contentDocument || !view || isLeaving(frame, view)) {
    return frameCodes.closed;
  }
  const { body, head } = view.document;
  if (!head) {
    return frameCodes.head;
  }
  if (!body?.firstChild) {
    return frameCodes.body;
  }
  if (![...body.childNodes].some(isVisible)) {
    return frameCodes.content;
  }
  return hasApi(view, namespace) ? frameCodes.api : undefined;
};

/** The window of a frame that can be recorded, or the number of the reason against it. */
export const inspectFrame = (frame: HTMLIFrameElement, namespace: string) => {
  try {
    // SAFETY: The window of a frame has the globals of every window.
    const view = frame.contentWindow as FrameWindow | null;
    const code = reasonAgainst(frame, view, namespace);
    return code === undefined && view
      ? { view }
      : { code: code ?? frameCodes.closed };
  } catch {
    return { code: frameCodes.failed };
  }
};
