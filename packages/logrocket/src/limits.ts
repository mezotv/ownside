import type { Diagnostics } from "./diagnostics.js";
import type { EncodedEvent, Encoder } from "./encoder.js";
import type { Settings } from "./options.js";
import type { Pending } from "./pending.js";
import type { Queue } from "./queue.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";

const reduxHelp = "https://docs.logrocket.com/reference/redux-logging";

const keyOf = (recordingID: string, sessionID: number) =>
  `${recordingID}/${sessionID}`;

interface LimitsOptions {
  diagnostics: Diagnostics;
  encoder: Encoder;
  onShutdown: (reason: string) => void;
  pending: Pending;
  queue: Queue;
  session: Session;
  settings: Settings;
  sink: Sink;
}

/** Collect encoded events and end the parts of a recording that grow too large. */
export const createLimits = ({
  diagnostics,
  encoder,
  onShutdown,
  pending,
  queue,
  session,
  settings,
  sink,
}: LimitsOptions) => {
  const { info, status } = session;
  const cleared = new Set<string>();
  let sources = new Map<string, number>();
  let truncatedType: string | undefined;
  let hasWarnedAboutRedux = false;
  const isCurrent = ({ recordingID, sessionID }: EncodedEvent["session"]) =>
    recordingID === info.recordingID && sessionID === info.sessionID;

  const noteRedux = (redux: EncodedEvent["redux"]) => {
    if (redux && !hasWarnedAboutRedux) {
      hasWarnedAboutRedux = true;
      sink.log(
        "warn",
        `LogRocket: the Redux state is over 1 MB. Shrink it with stateSanitizer before recording stops: ${reduxHelp}`
      );
    }
    if (redux === "too large") {
      status.isReduxDisabled = true;
      sink.log(
        "warn",
        `LogRocket: the Redux state is over 4 MB, so Redux is no longer recorded. Shrink it with a sanitizer: ${reduxHelp}`
      );
    }
  };
  const countBytes = (size: number) => {
    info.capturedBytes += size;
    const { allowedBytes, capturedBytes } = info;
    if (allowedBytes === 0 || capturedBytes <= allowedBytes) {
      return;
    }
    diagnostics.verbose(
      `This tab recorded ${capturedBytes} of ${allowedBytes} bytes`
    );
    diagnostics.reportShutdown("TAB_BYTE_LIMIT", {
      capturedTabBytes: capturedBytes,
    });
    diagnostics.addStateLog("new session after the byte limit of the tab");
    session.startNext({ shouldBuffer: false });
  };
  return {
    /** Check the memory that waiting events hold. */
    check() {
      if (queue.bytes > settings.maxWallBytes) {
        onShutdown("wallBytes");
        sink.log(
          "error",
          "LogRocket: too many events wait for encoding. Recording stops."
        );
        return;
      }
      if (
        !status.isReduxDisabled &&
        queue.bytesOf("redux.ReduxAction") > settings.maxWallStreamBytes
      ) {
        status.isReduxDisabled = true;
        sink.log(
          "warn",
          `LogRocket: Redux is no longer recorded, to save memory. A sanitizer can make the state smaller: ${reduxHelp}`
        );
      }
      if (
        !status.isConsoleDisabled &&
        queue.bytesOf("core.LogEvent") > settings.maxWallStreamBytes
      ) {
        status.isConsoleDisabled = true;
        sink.log(
          "warn",
          "LogRocket: to save memory, only console warnings and errors are recorded from now on."
        );
      }
    },
    clear(recordingID: string, sessionID: number) {
      cleared.add(keyOf(recordingID, sessionID));
      pending.clear({ recordingID, sessionID });
    },
    /** Forget everything that waits for upload. */
    clearAll() {
      cleared.add(keyOf(info.recordingID, info.sessionID));
      pending.clear();
    },
    /** Take over an event that is ready for upload. */
    receive(encoded: EncodedEvent) {
      const { bytes, redux, session: owner, source, truncated, type } = encoded;
      if (status.isTruncated) {
        return;
      }
      const isOurs = isCurrent(owner);
      if (!isOurs && cleared.has(keyOf(owner.recordingID, owner.sessionID))) {
        return;
      }
      if (isOurs && source) {
        sources.delete(source.key);
        sources.set(source.key, source.seqID);
        const [oldest] = sources.keys();
        if (
          sources.size > encoder.dedup.config.maxEntries &&
          oldest !== undefined
        ) {
          sources.delete(oldest);
        }
      }
      noteRedux(redux);
      pending.add(encoded);
      if (isOurs) {
        info.seenSeqID += 1;
      }
      if (truncated !== undefined) {
        truncatedType = type;
        status.isTruncated = true;
        sink.log("warn", truncated);
      } else if (isOurs) {
        countBytes(bytes.length);
      }
    },
    reset() {
      sources = new Map();
    },
    seed(entries: readonly { key: string; seqID: number }[]) {
      sources = new Map(entries.map(({ key, seqID }) => [key, seqID]));
    },
    /** Bodies that the next page of this tab can refer to. */
    sources: () => [...sources].filter(([, seqID]) => seqID < info.sentSeqID),
    /** The type of the event that ended the recording by its size. */
    truncatedType: () => truncatedType,
  };
};
export type Limits = ReturnType<typeof createLimits>;
