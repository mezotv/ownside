import type { Extension } from "./extension.js";
import { mediaNames } from "./media-names.js";
import { createMediaObjects } from "./media-objects.js";
import { createMediaTracker } from "./media-tracker.js";
import { createMedia, mediaEvents } from "./media.js";
import type { MediaEventOptions, MediaSessionOptions } from "./media.js";
import { accepted } from "./options.js";
import type { Runtime } from "./runtime.js";
import {
  anyOf,
  handler,
  integer,
  number,
  oneOf,
  openRecord,
  overrides,
  required,
  text,
} from "./schema.js";

const details = required(openRecord({}));
const sessionRule = anyOf(
  [
    required(
      openRecord({
        edgeConfigOverrides: overrides,
        getPlayerDetails: required(handler),
        playerId: required(text),
        xdm: openRecord({
          mediaCollection: openRecord({ sessionDetails: details }),
        }),
      })
    ),
    required(
      openRecord({
        edgeConfigOverrides: overrides,
        xdm: openRecord({
          mediaCollection: openRecord({
            playhead: required(number),
            sessionDetails: details,
          }),
        }),
      })
    ),
  ],
  "an object with playerId, getPlayerDetails and xdm.mediaCollection.sessionDetails, or an object with xdm.mediaCollection.playhead and xdm.mediaCollection.sessionDetails"
);
const eventType = required(oneOf(...mediaEvents));
const eventRule = anyOf(
  [
    required(
      openRecord({
        playerId: required(text),
        xdm: required(
          openRecord({ eventType, mediaCollection: openRecord({}) })
        ),
      })
    ),
    required(
      openRecord({
        xdm: required(
          openRecord({
            eventType,
            mediaCollection: required(
              openRecord({
                playhead: required(integer),
                sessionID: required(text),
              })
            ),
          })
        ),
      })
    ),
  ],
  "Error validating the sendMediaEvent command options."
);

/** Measure players with commands. */
export const streamingMediaExtension = (runtime: Runtime): Extension => {
  const media = createMedia(runtime, false);
  return {
    commands: {
      createMediaSession: {
        rule: sessionRule,
        run: (options) => media.start(accepted<MediaSessionOptions>(options)),
      },
      sendMediaEvent: {
        // Adobe reports this problem without a path.
        rule: (value, _path, warn) => eventRule(value, undefined, warn),
        run: (options) => media.send(accepted<MediaEventOptions>(options)),
      },
    },
    hooks: { event: media.event },
    name: "Streaming media",
  };
};

/** Measure players with the interface of Adobe's older media library. */
export const mediaTrackerExtension = (runtime: Runtime): Extension => {
  const { config, logger } = runtime;
  const media = createMedia(runtime, true);
  return {
    commands: {
      getMediaAnalyticsTracker: {
        run() {
          if (!config.streamingMedia) {
            throw new Error("Streaming media is not configured.");
          }
          logger.info("Streaming media is configured in legacy mode.");
          return {
            ...mediaNames,
            ...createMediaObjects(logger),
            getInstance: () =>
              createMediaTracker(media, logger, runtime.signal),
          };
        },
      },
    },
    hooks: { event: media.event },
    name: "Legacy Media Analytics",
  };
};
