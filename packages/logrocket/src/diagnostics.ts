import type { Fields } from "@ownside/core/values";

import { isSampled } from "./ids.js";
import type { Items } from "./items.js";
import type { Settings } from "./options.js";
import type { SessionInfo } from "./session.js";
import { sendReport } from "./uploader.js";

const mostLogs = 100;

export interface StateLog {
  message: string;
  recordingID: string;
  time: number;
}
interface VerboseLog {
  data: string;
  time: number;
}
interface DiagnosticsOptions {
  appID: string;
  info: () => SessionInfo;
  permission: AbortSignal;
  sdkVersion: string;
  settings: Settings;
  /** Memory use of the recorder. */
  usage: () => Fields;
}

/** Tell LogRocket about the state of the recorder itself. */
export const createDiagnostics = ({
  appID,
  info,
  permission,
  sdkVersion,
  settings,
  usage,
}: DiagnosticsOptions) => {
  let logs: StateLog[] = [];
  // Undefined until the server or the options decide.
  let isVerbose: boolean | undefined;
  let waiting: VerboseLog[] = [];
  const sendLog = ({ data, time }: VerboseLog) => {
    const { recordingID, sessionID, tabID, threadID } = info();
    sendReport(settings.statsURL, permission, {
      data,
      session: `${appID}/s/${recordingID}/${sessionID}`,
      tabID,
      threadID,
      time: new Date(time).toISOString(),
      type: "verboseLog",
    });
  };
  const sendStats = (extra: Fields = {}) =>
    sendReport(settings.statsURL, permission, {
      ...extra,
      appID,
      bytes: null,
      droppedStreamBytes: null,
      time: null,
      upload: null,
      ...usage(),
    });
  return {
    addStateLog(message: string) {
      logs = [
        ...logs,
        { message, recordingID: info().recordingID, time: Date.now() },
      ].slice(-mostLogs);
    },
    /** Send verbose logs for a share of all recordings, in percent. */
    enableVerbose(verbosity: number) {
      if (isVerbose !== undefined) {
        return;
      }
      const rate = Math.max(0, Math.min(verbosity || 0, 100)) / 100;
      isVerbose = isSampled(info().recordingID, rate);
      const entries = waiting;
      waiting = [];
      if (isVerbose) {
        for (const entry of entries) {
          sendLog(entry);
        }
      }
    },
    get isVerbose() {
      return isVerbose;
    },
    logs: (): Items[] => logs.map((entry) => ({ ...entry })),
    reportShutdown(reason: string, extra: Fields = {}) {
      const { recordingID, sessionID } = info();
      sendStats({
        ...extra,
        recordingID,
        sdkShutdownReason: reason,
        sdkType: "web",
        sdkVersion,
        sessionID,
      });
    },
    restore(stored: { isVerbose: boolean | undefined; logs: StateLog[] }) {
      ({ isVerbose, logs } = stored);
    },
    sampleStats() {
      if (Math.random() <= settings.statsSamplingRate) {
        sendStats();
      }
    },
    settleVerbose() {
      if (isVerbose === undefined) {
        isVerbose = false;
        waiting = [];
      }
    },
    verbose(data: string) {
      const entry = { data, time: Date.now() };
      if (isVerbose) {
        sendLog(entry);
      } else if (isVerbose === undefined) {
        waiting.push(entry);
      }
    },
  };
};
export type Diagnostics = ReturnType<typeof createDiagnostics>;
