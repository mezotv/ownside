/** Why no scheduler opened after an answer that asked for one. */
export type SkipReason =
  | "already_open"
  | "disabled_display"
  | "loader_removed"
  | "mount_failed"
  | "redirected"
  | "rejected_handoff"
  | "superseded_response";
/** Follows a scheduler's frame from its opening until it closes. */
export interface FrameWatcher {
  closed: (reason: string) => void;
  mounted: (frame: HTMLIFrameElement, isReused: boolean) => void;
  revealed: () => void;
  skipped: (reason: SkipReason) => void;
}

/** The loading screen that a scheduler replaces. */
export interface Cover {
  /** False if the visitor closed the loading screen or another form took it over. */
  isCurrent: () => boolean;
  /** Whether the visitor sees it. */
  isVisible: () => boolean;
  /** Take the screen away. */
  lift: () => { wasRemoved: boolean; wasShowingError: boolean };
  /** Close the scheduler if the visitor closes the loading screen first. */
  onInvalid: (signal: AbortSignal, task: () => void) => void;
  /** Take it away, unless it shows a message for the visitor. */
  refuse: () => void;
}
