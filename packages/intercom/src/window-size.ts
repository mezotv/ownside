import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";

import type { Route, Services } from "./services.js";

const key = "intercom.intercom-expanded-mode";
/** A narrow page always shows the messenger over its full width. */
const narrow = 480;
const talks = new Set<Route["view"]>([
  "attachments",
  "conversation",
  "product",
]);
/** Other views that only get wide after the visitor chose it. */
const details = new Set<Route["view"]>(["news-item", "ticket"]);

/** Decide when the window of the widget is wide, and let the visitor choose. */
export const createWindowSize = (
  { data, layout, metrics, session }: Services,
  current: () => Route | undefined,
  resized: () => void
) => {
  let wanted = readStorage("localStorage", key) !== "false";
  /** The visitor used the control since the page loaded. */
  let chosen = false;
  /** Products in the open conversation made the window wide. */
  let automatic = false;

  const available = () =>
    layout.name === "widget" && window.innerWidth > narrow;
  const isWide = () => {
    const view = current()?.view;
    if (!view || !available()) {
      return false;
    }
    const talking = talks.has(view);
    if (automatic && talking && (wanted || !chosen)) {
      return true;
    }
    const allowed =
      chosen ||
      session.state.settings.expand_messenger === true ||
      data.launcher.expand_messenger === true;
    return (
      wanted &&
      (view === "article" || (allowed && (talking || details.has(view))))
    );
  };
  return {
    get available() {
      return available();
    },
    get isWide() {
      return isWide();
    },
    /** The visitor went from one conversation to another. */
    reset() {
      automatic = false;
    },
    toggle(context: string, facts: Fields = {}) {
      const next = !isWide();
      metrics.add(
        [next ? "expanded" : "collapsed", "chrome", "messenger", context],
        facts
      );
      wanted = next;
      chosen = true;
      automatic = false;
      writeStorage("localStorage", key, String(next));
      resized();
    },
    /** The open conversation shows products. */
    widen() {
      if (!isWide() && available()) {
        automatic = true;
      }
    },
  };
};

export type WindowSize = ReturnType<typeof createWindowSize>;
