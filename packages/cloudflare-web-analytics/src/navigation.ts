import { observeRoutes } from "@ownside/core/page";
import { supportsSoftNavigations } from "@ownside/core/vitals";

/** How to detect client-side navigation. */
export const routeModes = {
  /** Do not report it. */
  None: 0,
  /** Use the Navigation API, or the History API in older browsers. */
  Routing: 1,
  /** Use soft navigation entries where the browser has them, otherwise as above. */
  SoftNavigation: 2,
} as const;
export type RouteMode = (typeof routeModes)[keyof typeof routeModes];

export interface NavigationListener {
  /** The visitor is going to another document. */
  onLeave: () => void;
  onRoute: (url: string, usesNavigationApi: boolean) => void;
  onSoftNavigation: (url: string, startTime: number) => void;
}

/** The address without its fragment. */
export const pageUrl = () => {
  const { origin, pathname, search } = location;
  return origin + pathname + search;
};

export const usesSoftNavigations = (mode: RouteMode) =>
  mode === routeModes.SoftNavigation && supportsSoftNavigations();

export const observeNavigation = (
  signal: AbortSignal,
  mode: RouteMode,
  { onLeave, onRoute, onSoftNavigation }: NavigationListener
) => {
  if (mode === routeModes.None) {
    return;
  }
  if (usesSoftNavigations(mode)) {
    const observer = new PerformanceObserver((list) => {
      for (const { name, startTime } of list.getEntries()) {
        onSoftNavigation(name, startTime);
      }
    });
    observer.observe({ buffered: true, type: "soft-navigation" });
    signal.addEventListener("abort", () => observer.disconnect());
    return;
  }
  if (globalThis.navigation) {
    navigation.addEventListener(
      "navigate",
      ({ canIntercept, destination }) => {
        if (!canIntercept) {
          return;
        }
        if (!destination.sameDocument) {
          onLeave();
        } else if (destination.url !== location.href) {
          onRoute(destination.url, true);
        }
      },
      { signal }
    );
    return;
  }
  let current = pageUrl();
  observeRoutes(signal, ["push", "pop"], () => {
    const next = pageUrl();
    if (next !== current) {
      current = next;
      onRoute(next, false);
    }
  });
};
