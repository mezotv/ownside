import { randomId } from "@ownside/core/crypto";

import { language, libraryName, libraryVersion } from "./environment.js";
import type { AmplitudeEvent } from "./events.js";
import type { EventPlugin } from "./plugin.js";
import type { Settings } from "./settings.js";

const describeVisit = (settings: Settings) => {
  const { appVersion, ingestionMetadata, trackingOptions } = settings.options;
  return {
    device_id: settings.deviceId,
    session_id: settings.sessionId,
    user_id: settings.userId,
    ...(appVersion && { app_version: appVersion }),
    ...((trackingOptions?.platform ?? true) && { platform: "Web" }),
    ...((trackingOptions?.language ?? true) && { language: language() }),
    ...((trackingOptions?.ipAddress ?? true) && { ip: "$remote" }),
    ...(ingestionMetadata && {
      ingestion_metadata: {
        source_name: ingestionMetadata.sourceName,
        source_version: ingestionMetadata.sourceVersion,
      },
    }),
  };
};

/** Adds the visitor, the session and the browser to every event. */
export const contextPlugin = (settings: Settings): EventPlugin => ({
  execute(event): AmplitudeEvent {
    const now = Date.now();
    const id = event.event_id ?? (settings.lastEventId ?? -1) + 1;
    settings.lastEventId = id;
    if (!event.time) {
      settings.lastEventTime = now;
    }
    return {
      insert_id: randomId(),
      partner_id: settings.options.partnerId,
      plan: settings.options.plan,
      time: now,
      ...describeVisit(settings),
      ...event,
      event_id: id,
      library: `${libraryName}/${libraryVersion}`,
      user_agent: navigator.userAgent,
    };
  },
  name: "@amplitude/plugin-context-browser",
  type: "before",
});
