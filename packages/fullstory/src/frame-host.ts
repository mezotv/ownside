import type { Value } from "@ownside/core/values";

import type { RecordedEvent } from "./events.js";
import type { FrameMessage } from "./frame-messages.js";
import type { InitConfig } from "./init-config.js";
import type { EventQueue, FramePlace } from "./queue.js";
import type { Session } from "./session-link.js";
import type { View } from "./view.js";

/** The recording of a frame that this script can read. */
export interface FrameRecording {
  setConsent: (granted: boolean) => void;
  stop: () => void;
}

/** What the watcher of frames needs from the page view. */
export interface FrameHost {
  /** Record a window of the same origin with the script of this page. */
  create: (view: View, place: Required<FramePlace>) => FrameRecording;
  endPreview: () => void;
  /** Pass on what the recorder in a frame recorded. */
  forward: (events: RecordedEvent[]) => void;
  /** Everything that a recorder in a frame needs, apart from its place. */
  introduce: () => Value[];
  /** Only events of the current page view may join it. */
  signature: string;
  /** Tell the frames of every window. */
  tellers: Set<(message: FrameMessage) => void>;
}

export const signatureOf = ({ pageId, sessionId, userId }: Session) =>
  `${userId}:${sessionId}:${pageId}`;

export interface Introduction {
  consent: boolean;
  init: InitConfig | undefined;
  queue: EventQueue;
  reply: Value;
  /** The hosts of the account. */
  app: string;
  edge: string;
  organization: string;
}

/** The recorders in frames get the reply of the service, so they do not ask for it again. */
export const introduction = ({
  app,
  consent,
  edge,
  init,
  organization,
  queue,
  reply,
}: Introduction): Value[] => [
  queue.startedAt,
  "https:",
  `${edge}/s/fs.js`,
  app,
  organization,
  init
    ? { env: init.env, privacy: { attributeBlocklist: init.rules } }
    : undefined,
  reply,
  consent,
  queue.now,
];
