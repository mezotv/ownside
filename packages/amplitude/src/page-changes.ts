/** Watch every change of the page content. */
export const observePageChanges = (
  signal: AbortSignal,
  changed: (records: MutationRecord[]) => void
) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.body, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};
/** Run work when the content changes or the browser starts to navigate. */
export const observeReactions = (signal: AbortSignal, react: () => void) => {
  observePageChanges(signal, react);
  window.navigation?.addEventListener("navigate", react, { signal });
};
