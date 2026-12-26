import type { Fields } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { FeedNotification } from "./feed-model.js";
import type { FeedReports } from "./feed-reports.js";
import type { Network } from "./network.js";
import type { Push } from "./push.js";
import type { FeedSettings } from "./site.js";

/** What the services of the page do for the feed. */
export interface FeedParts {
  network: Network;
  push: Push;
  reports: FeedReports;
  scope: Scope;
  settings: FeedSettings;
  /** Remember that the visitor gave an email address. */
  subscribed: () => void;
  /** Let campaigns react to a completed notification. */
  whenCompleted: (notification: FeedNotification) => void;
}
/** What a view can ask of the panel that shows it. */
export interface FeedActions extends FeedParts {
  announce: (text: string) => void;
  back: () => void;
  close: () => void;
  complete: (
    notification: FeedNotification,
    index: number,
    payload?: Fields | null
  ) => void;
  hide: (index: number) => void;
  markClicked: (notification: FeedNotification, index: number) => void;
  open: (index: number) => void;
}
