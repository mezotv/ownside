import type { Activity } from "./activity.js";
import type { RecordedEvent } from "./encoder.js";
import type { Enrichment } from "./enrich.js";
import { guarded, isString, inspect } from "./items.js";
import type { Observers } from "./observers.js";
import type { Settings } from "./options.js";
import type { Queue } from "./queue.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";

export type Print = (level: "error" | "warn", message: string) => void;

export interface CaptureParts {
  activity: Activity;
  enrichment: Enrichment;
  observers: Observers;
  /** Runs after each event that was accepted. */
  onAccepted: (event: RecordedEvent) => void;
  onIdle: () => void;
}
interface CaptureOptions {
  print: Print;
  queue: Queue;
  session: Session;
  settings: Settings;
}

/** Give each event its number, time and session, and pass it on. */
export const createCapture = ({
  print,
  queue,
  session,
  settings,
}: CaptureOptions) => {
  const { info, status } = session;
  let parts: CaptureParts | undefined;
  let fixedTime: number | undefined;
  const sink: Sink = {
    add(type, build, { href, size, stack, threadID, time } = {}) {
      if (
        status.isTruncated ||
        (type.startsWith("redux.") && status.isReduxDisabled)
      ) {
        return;
      }
      const now = Date.now();
      const eventTime = fixedTime ?? time ?? now;
      const timeOffset = eventTime - info.startTime;
      const address = href ?? location.href;
      const isMuted = (logLevel: string) =>
        type === "core.LogEvent" &&
        status.isConsoleDisabled &&
        logLevel !== "ERROR" &&
        logLevel !== "WARN";
      session.capture(eventTime, type, (isIdle) => {
        const data = build({ seqID: info.seqID, time: eventTime });
        if (!data || !parts) {
          return;
        }
        const { activity, enrichment, observers, onAccepted, onIdle } = parts;
        const { causes, isDropped, isNetworkError } = enrichment.enrich(
          type,
          data,
          { href: sink.sanitizeUrl(address), stack, time: eventTime },
          !status.isReduxDisabled
        );
        if (isIdle) {
          onIdle();
        }
        if (isDropped || status.isDisabled || isMuted(String(data.logLevel))) {
          return;
        }
        // The description can add events of its own, which come first.
        const { seqID } = info;
        info.seqID = seqID + 1;
        enrichment.remember(type, isNetworkError, { seqID, time: eventTime });
        const { canSkipAssetCache, ...fields } = data;
        const event: RecordedEvent = {
          ...(canSkipAssetCache && { canSkipAssetCache: true }),
          causalSeqIDs: causes,
          data: fields,
          seqID,
          sessionID: info.sessionID,
          stackTrace: stack,
          threadID: threadID ?? info.threadID,
          time: eventTime,
          timeOffset,
          type,
        };
        const { recordingID, sessionID, tabID } = info;
        queue.add(event, { recordingID, sessionID, tabID }, size);
        observers.observe(event);
        activity.observe(event, time ?? now);
        onAccepted(event);
      });
    },
    log(level, text) {
      if (settings.shouldDebugLog) {
        print(level, text);
      }
      if (!status.isDisabled) {
        sink.add("core.LogEvent", () => ({
          args: [text],
          logLevel: level.toUpperCase(),
        }));
      }
    },
    sanitizeUrl(url = "") {
      if (!settings.urlSanitizer) {
        return url;
      }
      try {
        const result = settings.urlSanitizer(url);
        return isString(inspect(result)) ? String(result) : "";
      } catch (error) {
        console.error(error);
        return "";
      }
    },
  };
  return {
    connect(next: CaptureParts) {
      parts = next;
    },
    sink,
    /** Record everything that the work adds with one time. */
    withFixedTime(work: () => void) {
      fixedTime = Date.now();
      guarded(work);
      fixedTime = undefined;
    },
  };
};
