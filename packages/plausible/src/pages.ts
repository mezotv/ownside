import { observeRoutes } from "@ownside/core/page";

const isVisible = () => document.visibilityState === "visible";

/** Report the first visible page, client-side navigation and restored pages. */
export const observePages = (
  signal: AbortSignal,
  hashBasedRouting: boolean,
  view: () => void
) => {
  let path: string | undefined;
  const report = () => {
    path = location.pathname;
    view();
  };
  observeRoutes(signal, hashBasedRouting ? ["hash"] : ["push", "pop"], () => {
    if (hashBasedRouting || path !== location.pathname) {
      report();
    }
  });
  if (isVisible()) {
    report();
  } else {
    document.addEventListener(
      "visibilitychange",
      () => {
        if (path === undefined && isVisible()) {
          report();
        }
      },
      { signal }
    );
  }
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      if (persisted) {
        report();
      }
    },
    { signal }
  );
};
