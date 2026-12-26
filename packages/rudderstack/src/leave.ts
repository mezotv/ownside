/**
 * Report that the visitor leaves the page. The page can come back after the
 * window lost focus or the tab was hidden, but not after it unloads. Browsers
 * hide the page right after "beforeunload", which most callers wait for.
 */
export const onPageLeave = (
  signal: AbortSignal,
  report: (canReturn: boolean) => void,
  includeUnload = false
) => {
  let left = false;
  const leave = (canReturn: boolean) => {
    if (left) {
      return;
    }
    left = true;
    report(canReturn);
    setTimeout(() => {
      left = false;
    }, 0);
  };
  const back = () => {
    left = false;
  };
  if (includeUnload) {
    window.addEventListener("beforeunload", () => leave(false), { signal });
  }
  window.addEventListener("blur", () => leave(true), { signal });
  window.addEventListener("focus", back, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        leave(true);
      } else {
        back();
      }
    },
    { signal }
  );
};
