import { later } from "@ownside/core/client";

import { hashPath } from "./addresses.js";
import { withoutPageIds } from "./page-ids.js";

const navigationDelay = 50;
const pollInterval = 200;

/** Whether two addresses show the same page. A fragment alone changes nothing. */
export const isSamePage = (
  previous: string,
  next: string,
  trackHashChanges: boolean
) => {
  if (previous === next) {
    return true;
  }
  const from = new URL(withoutPageIds(previous));
  const to = new URL(withoutPageIds(next));
  const readRoute = ({ hash }: URL) =>
    trackHashChanges ? hashPath(hash) : undefined;
  const route = readRoute(to);
  const isScroll = route === undefined && to.hash !== "";
  return (
    from.origin === to.origin &&
    from.pathname === to.pathname &&
    from.search === to.search &&
    (route === readRoute(from) || isScroll)
  );
};

interface PrerenderDocument extends Document {
  prerendering?: boolean;
}
/** Run now, or when the visitor opens a page that the browser loaded in advance. */
export const whenActivated = (signal: AbortSignal, task: () => void) => {
  const page: PrerenderDocument = document;
  if (page.prerendering) {
    page.addEventListener("prerenderingchange", task, { once: true, signal });
  } else {
    task();
  }
};

/** Notice client-side navigation, a moment after the address has changed. */
export const observeNavigation = (
  signal: AbortSignal,
  trackHashChanges: boolean,
  onNavigate: () => void
) => {
  let cancel: (() => void) | undefined;
  const schedule = () => {
    cancel?.();
    cancel = later(signal, navigationDelay, onNavigate);
  };
  if (window.navigation) {
    window.navigation.addEventListener("navigate", schedule, { signal });
    return;
  }
  let { href } = location;
  const timer = setInterval(() => {
    if (location.href !== href) {
      ({ href } = location);
      schedule();
    }
  }, pollInterval);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  window.addEventListener("popstate", schedule, { signal });
  if (trackHashChanges) {
    window.addEventListener("hashchange", schedule, { signal });
  }
};
