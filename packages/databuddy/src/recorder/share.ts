import { isCallable } from "@ownside/core/callable";

const shareWindow = 2500;

/** Tell when a page opens the share dialog, once the click that opened it is over. */
export const observeShare = (signal: AbortSignal, onShare: () => void) => {
  const own = Object.getOwnPropertyDescriptor(navigator, "share");
  const original = navigator.share;
  if (!isCallable(original)) {
    return;
  }
  const reportSoon = () => setTimeout(onShare, 0);
  const reportAfterClick = () => {
    const settled = new AbortController();
    const report = () => {
      if (!settled.signal.aborted) {
        settled.abort();
        reportSoon();
      }
    };
    window.addEventListener("click", report, {
      capture: true,
      signal: settled.signal,
    });
    setTimeout(report, shareWindow);
  };
  let isClick = false;
  const noteClick = () => {
    isClick = true;
    queueMicrotask(() => {
      isClick = false;
    });
  };
  window.addEventListener("click", noteClick, { capture: true, signal });
  const share = (data?: ShareData) => {
    const canShare =
      navigator.userActivation?.isActive !== false &&
      navigator.canShare?.(data) !== false;
    if (canShare && !signal.aborted) {
      (isClick ? reportSoon : reportAfterClick)();
    }
    return original.call(navigator, data);
  };
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: share,
    writable: true,
  });
  signal.addEventListener("abort", () => {
    if (navigator.share !== share) {
      return;
    }
    if (own) {
      Object.defineProperty(navigator, "share", own);
    } else {
      Reflect.deleteProperty(navigator, "share");
    }
  });
};
