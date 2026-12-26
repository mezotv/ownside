import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isEmpty, recordAt } from "./data.js";
import type { Logger } from "./logger.js";
import { adMembers, mediaNames, sessionMembers } from "./media-names.js";
import type { Media, MediaXdm } from "./media.js";
import { isCount } from "./options.js";
import type { Options } from "./options.js";
import { untilStopped } from "./stopping.js";

interface Tracked {
  playerId: string;
  playhead: number;
  quality: Fields | null;
}
type Answer = Options | Promise<Options | Fields>;

// The service knows fewer actions than players report.
const actions = new Map<string, string>([
  ["bufferComplete", "play"],
  ["seekComplete", "play"],
  ["seekStart", "pauseStart"],
  ["stateEnd", "statesUpdate"],
  ["stateStart", "statesUpdate"],
]);
const stateLists = new Map<string, string>([
  ["stateEnd", "statesEnd"],
  ["stateStart", "statesStart"],
]);
const eventNames = new Set<string>(Object.values(mediaNames.Event));

const describe = (
  name: string,
  details: Fields = {},
  metadata: Fields = {}
): MediaXdm => {
  const eventType = `media.${actions.get(name) ?? name}`;
  const states = stateLists.get(name);
  if (states) {
    return { eventType, mediaCollection: { [states]: [details] } };
  }
  const collection: Fields = structuredClone(details);
  const custom: Fields[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    const session = sessionMembers.get(key);
    const advertising = adMembers.get(key);
    if (session) {
      recordAt(collection, "sessionDetails")[session] = value;
    } else if (advertising) {
      recordAt(collection, "advertisingDetails")[advertising] = value;
    } else {
      custom.push({ name: key, value });
    }
  }
  return {
    eventType,
    mediaCollection: {
      ...collection,
      ...(custom.length > 0 && { customMetadata: custom }),
    },
  };
};

/** Measure one player with the methods of Adobe's Media Analytics SDK. */
export const createMediaTracker = (
  media: Media,
  logger: Logger,
  signal: AbortSignal
) => {
  let tracked: Tracked | undefined;
  const completed = () => logger.warn("The Media Session was completed.");
  const send = (name: string, details?: Fields, metadata?: Fields): Answer => {
    if (!tracked) {
      completed();
      return {};
    }
    const { playerId } = tracked;
    return untilStopped(signal, () =>
      media.send({ playerId, xdm: describe(name, details, metadata) })
    );
  };
  return {
    destroy() {
      logger.warn("Destroy called, destroying the tracker.");
      tracked = undefined;
    },
    trackComplete: () => send("sessionComplete"),
    trackError(errorId: string) {
      logger.warn(`trackError(${errorId})`);
      return send("error", {
        errorDetails: { name: errorId, source: "player" },
      });
    },
    trackEvent(name: string, info?: Fields, metadata?: Fields): Answer {
      if (info && isEmpty(info)) {
        logger.warn("Invalid media object.");
        return {};
      }
      if (tracked && !eventNames.has(name)) {
        logger.warn("Invalid event type");
        return {};
      }
      return send(name, info, metadata);
    },
    trackPause: () => send("pauseStart"),
    trackPlay: () => send("play"),
    trackSessionEnd: () => send("sessionEnd"),
    trackSessionStart(mediaObject: Fields, metadata?: Fields): Answer {
      if (isEmpty(fieldsOf(mediaObject))) {
        logger.warn("Invalid media object");
        return {};
      }
      if (!tracked) {
        logger.warn(
          "The Media Session was completed. Restarting a new session."
        );
        tracked = {
          playerId: crypto.randomUUID(),
          playhead: 0,
          quality: null,
        };
      }
      const current = tracked;
      return untilStopped(signal, () =>
        media.start({
          getPlayerDetails: () => ({
            playhead: current.playhead,
            qoeDataDetails: current.quality,
          }),
          playerId: current.playerId,
          xdm: describe("sessionStart", mediaObject, metadata),
        })
      );
    },
    updatePlayhead(time: number) {
      if (!tracked) {
        completed();
      } else if (isCount(time)) {
        tracked.playhead = Math.trunc(time);
      }
    },
    updateQoEObject(quality?: Fields) {
      if (!tracked) {
        completed();
      } else if (quality) {
        tracked.quality = quality;
      }
    },
  };
};
export type MediaTracker = ReturnType<typeof createMediaTracker>;
