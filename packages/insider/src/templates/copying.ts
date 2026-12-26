import { delegate, find, has } from "./dom.js";

const copy = (text: string) => {
  const write = (event: ClipboardEvent) => {
    event.clipboardData?.setData("text/plain", text);
    event.preventDefault();
  };
  document.addEventListener("copy", write, { once: true });
  // Unlike the newer interface, this also works on pages without HTTPS.
  const isCopied = document.execCommand("copy");
  document.removeEventListener("copy", write);
  return isCopied;
};
const textFor = (button: HTMLElement) => {
  const { clipboardTarget, clipboardText } = button.dataset;
  if (clipboardText !== undefined) {
    return clipboardText;
  }
  const target = clipboardTarget ? find(clipboardTarget) : undefined;
  return target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
    ? target.value
    : target?.textContent;
};

/** Copy a coupon code when the visitor clicks a button. */
export const followCopyButtons = (
  signal: AbortSignal,
  selector: string,
  close: () => void
) =>
  delegate(signal, "click", selector, (_event, button) => {
    const text = textFor(button);
    if (text && copy(text)) {
      if (has(button, "ins-close-on-click")) {
        close();
      }
      getSelection()?.removeAllRanges();
    }
  });
