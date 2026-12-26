import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";

import { guarded, isString, member, numericOf, stringOf } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Settings } from "./options.js";
import type { Session, SessionLink } from "./session.js";

/** A native app receives messages without an origin. */
interface Receiver {
  postMessage?: (message: Items | string) => void;
}
interface AppWindow {
  LogRocketMobile?: Receiver;
  lr_android_messagehandler?: Receiver;
  webkit?: {
    messageHandlers?: { LogRocketMobile?: Receiver; lr_mobile?: Receiver };
  };
}
export type WebViewMode =
  | "android"
  | "ios"
  | "legacy/android"
  | "legacy/ios"
  | undefined;

interface WebViewOptions {
  addDebugLog: (message: string) => void;
  addStateLog: (message: string) => void;
  appID: string;
  onShutdown: (reason: string) => void;
  session: Session;
  settings: Settings;
  signal: AbortSignal;
}

// SAFETY: Native apps add these optional members to the window of their web view.
const appWindow = () => window as Window & AppWindow;
const canReceive = (receiver: Receiver | undefined) =>
  isCallable(receiver?.postMessage);
const findMode = (): WebViewMode => {
  const { LogRocketMobile, webkit } = appWindow();
  if (canReceive(LogRocketMobile)) {
    return "android";
  }
  if (canReceive(webkit?.messageHandlers?.LogRocketMobile)) {
    return "ios";
  }
  const agent = navigator.userAgent.toLowerCase();
  if (agent.indexOf("android") > 0 && agent.indexOf("wv") > 0) {
    return "legacy/android";
  }
  return webkit?.messageHandlers ? "legacy/ios" : undefined;
};
const deliver = (receiver: Receiver | undefined, message: Items | string) => {
  receiver?.postMessage?.(message);
};
const parse = (data: Item): Item =>
  isString(data) ? guarded((): Item => JSON.parse(data)) : data;

/** Link the session of a page inside a native app to the recording of the app. */
export const createWebView = ({
  addDebugLog,
  addStateLog,
  appID,
  onShutdown,
  session,
  settings,
  signal,
}: WebViewOptions) => {
  const { info, status } = session;
  const mode = findMode();
  const isCurrent = mode === "android" || mode === "ios";
  let isConnected = false;
  let isJoining = false;

  const send = (message: Items) => {
    const { LogRocketMobile, lr_android_messagehandler, webkit } = appWindow();
    const handlers = webkit?.messageHandlers;
    guarded(() => {
      if (mode === "android") {
        deliver(LogRocketMobile, JSON.stringify(message));
      } else if (mode === "ios") {
        deliver(handlers?.LogRocketMobile, message);
      } else if (handlers?.lr_mobile?.postMessage) {
        deliver(handlers.lr_mobile, message);
      } else {
        deliver(lr_android_messagehandler, JSON.stringify(message));
      }
    });
  };
  if (isCurrent) {
    addDebugLog(`this web view runs in mode ${mode}`);
  }
  const debug = (message: string) => {
    if (isCurrent) {
      addDebugLog(message);
      send({ appID, message, type: "LOGROCKET_DEBUG_MESSAGE" });
    }
  };
  const announce = (message: Items) => {
    debug(`Posting message ${String(message.type)} to ${mode}`);
    send({ appID, ...message });
  };
  const viewID = () => info.webViewID ?? 0;
  const release = () => {
    if (status.isBuffering) {
      session.flush();
    }
  };

  const joinApp = (message: Item, recordingID: string, sessionID: number) => {
    isJoining = true;
    try {
      const place = `${info.recordingID}/${info.sessionID}`;
      addStateLog(
        status.isBuffering
          ? "the app named its session during buffering"
          : `the app named its session during ${place}`
      );
      if (recordingID !== info.recordingID || sessionID > info.sessionID) {
        session.startSpecific(recordingID, sessionID, {
          limitedReset: status.isBuffering,
        });
      }
      if (member(message, "confirmed")) {
        session.confirm(recordingID, sessionID);
      }
    } finally {
      isJoining = false;
    }
    isConnected = true;
    info.webViewID = numericOf(member(message, "webViewID"));
    announce({
      recordingID: info.recordingID,
      sessionID: info.sessionID,
      tabID: info.tabID,
      type: "LOGROCKET_WEB_VIEW_LINK_VIEW",
      webViewID: info.webViewID,
    });
    release();
  };
  const receive = (message: Item) => {
    const type = stringOf(member(message, "type"));
    if (!type?.startsWith("LOGROCKET_WEB_VIEW_")) {
      return;
    }
    if (member(message, "appID") !== appID) {
      debug(
        `Skip message ${type} from ${mode} with appID ${String(member(message, "appID"))}`
      );
      return;
    }
    debug(`Handle message ${type} from ${mode} ${JSON.stringify(message)}`);
    const recordingID = stringOf(member(message, "recordingID")) ?? "";
    const sessionID = numericOf(member(message, "sessionID")) ?? 0;
    const place = `${info.recordingID}/${info.sessionID}`;
    if (type === "LOGROCKET_WEB_VIEW_SESSION_INFO") {
      joinApp(message, recordingID, sessionID);
    } else if (type === "LOGROCKET_WEB_VIEW_NEW_SESSION") {
      addStateLog(`the app began a session during ${place}`);
      isConnected = false;
      session.startSpecific(recordingID, sessionID);
    } else if (type === "LOGROCKET_WEB_VIEW_ACTIVITY") {
      const isOurs = member(message, "webViewID") === viewID();
      if (!status.isInactive && isConnected && isOurs) {
        session.share({
          lastActivity: numericOf(member(message, "activityTime")) ?? 0,
          recordingID: info.recordingID,
          sessionID: info.sessionID,
        });
      }
    } else if (type === "LOGROCKET_WEB_VIEW_RECORDING_STATUS") {
      const isConfirmed = member(message, "status");
      addStateLog(`the app sent status ${String(isConfirmed)} during ${place}`);
      if (isConfirmed) {
        session.confirm(recordingID, sessionID);
      }
    }
  };
  const sendLegacyInit = () =>
    send({
      tabID: info.tabID,
      type: "LR_INIT_WEBVIEW",
      webViewID: info.webViewID,
    });
  /** The protocol of apps with an older version of the mobile SDK. */
  const receiveLegacy = (message: Item) => {
    const type = member(message, "type");
    if (type === "LR_WEB_VIEW_SHUTDOWN") {
      onShutdown("webViewShutdown");
    } else if (type === "LR_WEB_VIEW_RECEIVE_SESSION_INFO") {
      const shared = member(message, "sessionInfo");
      info.recordingID =
        stringOf(member(shared, "recordingID")) ?? info.recordingID;
      info.sessionID = numericOf(member(shared, "sessionID")) ?? info.sessionID;
      info.webViewID = numericOf(member(shared, "webViewID"));
      isConnected = true;
      sendLegacyInit();
      release();
    }
  };
  const listen = (handler: (message: Item) => void) => {
    window.addEventListener(
      "message",
      ({ data, source }: MessageEvent<Item>) => {
        const isTrusted = isCurrent
          ? source === null || source === window
          : source === window;
        if (!status.isUnloaded && isTrusted) {
          guarded(() => handler(isCurrent ? parse(data) : data));
        }
      },
      { signal }
    );
  };

  const link: SessionLink = {
    isWaiting: mode !== undefined,
    onActivity(activityTime) {
      if (isCurrent && isConnected) {
        announce({
          activityTime,
          type: "LOGROCKET_WEB_VIEW_ACTIVITY",
          webViewID: viewID(),
        });
      }
    },
    onNewSession() {
      if (isCurrent && !isJoining) {
        isConnected = false;
        announce({
          recordingID: info.recordingID,
          sessionID: info.sessionID,
          type: "LOGROCKET_WEB_VIEW_NEW_SESSION",
          webViewID: viewID(),
        });
      }
    },
    onRecordingStatus(recordingID, sessionID, value) {
      if (isCurrent) {
        announce({
          recordingID,
          sessionID,
          status: value,
          type: "LOGROCKET_WEB_VIEW_RECORDING_STATUS",
          webViewID: viewID(),
        });
      }
    },
    onStart() {
      if (isCurrent) {
        listen(receive);
        announce({ type: "LOGROCKET_WEB_VIEW_WEB_SDK_INIT" });
      } else if (mode) {
        later(signal, 0, () => {
          if (info.webViewID && !isConnected) {
            sendLegacyInit();
          }
        });
        listen(receiveLegacy);
        every(signal, settings.connectedTabCheckInterval, () => {
          if (!status.isDisabled && !status.isUnloaded) {
            send({
              lastActivity: info.lastActivityTime,
              sessionID: info.sessionID,
              type: "WEB_VIEW_ACTIVITY",
              webViewID: info.webViewID,
            });
          }
        });
      }
    },
  };
  return { isCurrent, link, mode };
};
