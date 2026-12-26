import { every, later } from "@ownside/core/client";

import { findRootDomain, isWithin } from "./cookies.js";
import {
  guarded,
  inspect,
  isString,
  member,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { Settings } from "./options.js";
import type { Session, SessionLink } from "./session.js";

const latestVersion = 2;
const longestRetry = 8;
const messageTypes = new Set([
  "CROSS_ORIGIN_ACTIVITY",
  "LR_IFRAME_CHILD_SDK_INIT",
  "LR_IFRAME_RECEIVE_SESSION_INFO",
  "LR_INIT_IFRAME",
  "RECORDING_STATUS",
  "RETRY_LR_IFRAME_INIT",
]);

/** Messages from which the version of the sender can be told. */
const introductions = new Set([
  "LR_IFRAME_CHILD_SDK_INIT",
  "LR_IFRAME_RECEIVE_SESSION_INFO",
  "LR_INIT_IFRAME",
]);

/** A frame element that the recorder knows by its node ID. */
export interface FrameNode {
  element: HTMLIFrameElement;
  id: number;
  isLinked: boolean;
}
interface FrameHost {
  frames: () => FrameNode[];
}
export type FrameMode = "cross-origin" | "same-origin" | undefined;

const isSameOrigin = (other: Window) => {
  try {
    return isString(other.location.origin);
  } catch {
    return false;
  }
};
const findMode = ({
  childDomains,
  mergeIframes,
  parentDomain,
}: Settings): FrameMode => {
  if (!mergeIframes || window.parent === window) {
    return;
  }
  return isSameOrigin(window.parent) && !parentDomain && !childDomains?.length
    ? "same-origin"
    : "cross-origin";
};
const hostOf = (origin: string) =>
  origin.replace(/^[a-z][\d+.a-z-]*:\/\//iu, "").replace(/:\d+$/u, "");
/** The node ID that a recorder in the parent page gave to this frame. */
export const ownFrameID = () =>
  guarded(() =>
    numericOf(member(member(inspect(window.frameElement), "__lr"), "id"))
  );

interface FramesOptions {
  addDebugLog: (message: string) => void;
  addStateLog: (message: string) => void;
  appID: string;
  onChildFrame: (iframeNodeID: number, tabID: string) => void;
  session: Session;
  settings: Settings;
  signal: AbortSignal;
}

/** Link the session of this page to the recorders in its parent and child frames. */
export const createFrames = ({
  addDebugLog,
  addStateLog,
  appID,
  onChildFrame,
  session,
  settings,
  signal,
}: FramesOptions) => {
  const { info, status } = session;
  const { childDomains, mergeIframes, parentDomain } = settings;
  const mode = findMode(settings);
  const isConfigured = Boolean(parentDomain) || childDomains !== undefined;
  const rootDomain =
    mergeIframes && !isConfigured
      ? findRootDomain(location.hostname)
      : undefined;
  const known = new WeakMap<Window, { origin: string; version: number }>();
  const retries = new WeakMap<Element, number>();
  let host: FrameHost | undefined;
  let parentOrigin: string | undefined;
  let isLinked = false;
  let isJoining = false;
  let hasForeignChild = false;
  let isPolling = false;

  if (mode) {
    addStateLog(`Detected a ${mode} iframe`);
  }
  if (rootDomain) {
    addStateLog(`Frames under ${rootDomain} may merge automatically`);
  }
  const canMergeChildren = () =>
    Boolean(childDomains?.length) ||
    (rootDomain !== undefined && hasForeignChild);
  const canMergeWindow = (child: Window | null) => {
    if (childDomains?.length) {
      return true;
    }
    const frame = child ? known.get(child) : undefined;
    return (
      rootDomain !== undefined &&
      frame !== undefined &&
      frame.origin !== location.origin
    );
  };
  const canMergeOrigin = (origin: string) =>
    isConfigured
      ? parentDomain === "*" ||
        parentDomain === origin ||
        Boolean(
          childDomains?.some((entry) => entry === "*" || entry === origin)
        )
      : rootDomain !== undefined && isWithin(rootDomain, hostOf(origin));
  const ownVersion = () =>
    mode === "cross-origin" || childDomains !== undefined || canMergeChildren()
      ? latestVersion
      : 1;

  const describe = (text: string, message: Items) =>
    addDebugLog(`${text} ${JSON.stringify(message)}`);
  const post = (target: Window, message: Items, origin: string) =>
    guarded(() => target.postMessage({ appID, ...message }, origin));
  const toParent = (message: Items) => {
    const origin =
      parentDomain ??
      parentOrigin ??
      (mode === "same-origin" ? window.origin : undefined);
    const isKnown =
      origin !== undefined ||
      mode !== "cross-origin" ||
      message.type === "LR_IFRAME_CHILD_SDK_INIT";
    if (!isKnown) {
      describe(
        `Skip message ${String(message.type)} to parent window, its origin is not known yet`,
        message
      );
      return;
    }
    describe(
      `Send message ${String(message.type)} to parent window ${origin ?? "*"}`,
      message
    );
    post(window.parent, message, origin ?? "*");
  };
  const toChild = (target: Window, message: Items) => {
    const frame = known.get(target);
    const anyone =
      rootDomain === undefined || message.type === "RETRY_LR_IFRAME_INIT"
        ? ["*"]
        : [];
    const origins = frame ? [frame.origin] : (childDomains ?? anyone);
    describe(
      `Send message ${String(message.type)} to child window ${origins.join(", ")}`,
      message
    );
    for (const origin of origins) {
      post(target, message, origin);
    }
  };
  const sendInit = (nodeID?: number) =>
    toParent({
      type: "LR_INIT_IFRAME",
      ...(ownVersion() === latestVersion && {
        recordingID: info.recordingID,
        sessionID: info.sessionID,
        version: latestVersion,
      }),
      isCrossDomain: mode === "cross-origin",
      nodeID,
      tabID: info.tabID,
    });
  const announce = () => {
    if (mode === "same-origin") {
      sendInit();
    } else {
      toParent({ type: "LR_IFRAME_CHILD_SDK_INIT" });
    }
  };
  const shareSession = ({ element, id, isLinked: isDone }: FrameNode) => {
    const target = element.contentWindow;
    if (!target || isDone) {
      return;
    }
    toChild(target, {
      nodeID: id,
      sessionInfo: {
        confirmed: session.current(),
        lastActivity: info.lastActivityTime,
        recordingConditionThreshold: info.recordingConditionThreshold,
        recordingID: info.recordingID,
        sessionID: info.sessionID,
      },
      type: "LR_IFRAME_RECEIVE_SESSION_INFO",
      version: ownVersion(),
    });
  };
  const frameOf = (source: Window) =>
    host?.frames().find(({ element }) => element.contentWindow === source);
  const notify = (message: Items) => {
    if (!isLinked) {
      return;
    }
    if (mode) {
      toParent(message);
    }
    if (canMergeChildren()) {
      for (const frame of host?.frames() ?? []) {
        if (frame.isLinked && frame.element.contentWindow) {
          toChild(frame.element.contentWindow, message);
        }
      }
    }
  };

  const linkChild = (
    frame: FrameNode | undefined,
    id: number,
    tabID: string
  ) => {
    if (tabID === info.tabID) {
      addStateLog(`Ignoring self-referential iframe init for tab ${tabID}`);
      return;
    }
    if (frame) {
      frame.isLinked = true;
    }
    onChildFrame(id, tabID);
  };
  const receiveForeignInit = (
    message: Item,
    source: Window,
    origin: string
  ) => {
    const nodeID = numericOf(member(message, "nodeID"));
    const isLatest = member(message, "version") === latestVersion;
    if (nodeID) {
      isLinked ||= isLatest;
      linkChild(
        host?.frames().find(({ id }) => id === nodeID),
        nodeID,
        stringOf(member(message, "tabID")) ?? ""
      );
      return;
    }
    if (!canMergeOrigin(origin)) {
      return;
    }
    const recordingID = stringOf(member(message, "recordingID"));
    const sessionID = numericOf(member(message, "sessionID"));
    if (
      isLatest &&
      recordingID !== undefined &&
      sessionID !== undefined &&
      (recordingID !== info.recordingID || sessionID > info.sessionID)
    ) {
      session.startSpecific(recordingID, sessionID);
      if (status.isBuffering) {
        session.flush();
      }
      return;
    }
    const frame = frameOf(source);
    if (frame) {
      shareSession(frame);
    }
  };
  const receiveInit = (message: Item, source: Window) => {
    const frame = frameOf(source);
    if (frame) {
      if (!frame.isLinked) {
        linkChild(frame, frame.id, stringOf(member(message, "tabID")) ?? "");
      }
      return;
    }
    // The frame can start before this page has recorded its element.
    const element = guarded(() => source.frameElement);
    if (!element) {
      return;
    }
    const attempt = retries.get(element) ?? 0;
    if (attempt >= longestRetry) {
      addStateLog(
        `Failed to initialize same-origin iframe after ${longestRetry} attempts.`
      );
      return;
    }
    retries.set(element, attempt + 1);
    later(signal, 2 ** attempt * 100 + 100 * Math.random(), () =>
      post(source, { type: "RETRY_LR_IFRAME_INIT" }, "*")
    );
  };
  const receiveSession = (message: Item, origin: string) => {
    const shared = member(message, "sessionInfo");
    const recordingID = stringOf(member(shared, "recordingID"));
    const sessionID = numericOf(member(shared, "sessionID"));
    if (
      mode !== "cross-origin" ||
      recordingID === undefined ||
      sessionID === undefined
    ) {
      return;
    }
    const version = numericOf(member(message, "version")) ?? 1;
    parentOrigin = origin;
    if (status.isBuffering) {
      addStateLog(
        `the parent frame (v${version}) named its session during buffering`
      );
      info.recordingID = recordingID;
      info.sessionID = sessionID;
    } else {
      addStateLog(
        `Received v${version} iframe session info while recording to ${info.recordingID}/${info.sessionID}`
      );
      isJoining = true;
      try {
        session.startSpecific(recordingID, sessionID);
      } finally {
        isJoining = false;
      }
    }
    const nodeID = numericOf(member(message, "nodeID"));
    info.lastActivityTime =
      numericOf(member(shared, "lastActivity")) ?? info.lastActivityTime;
    info.iframeID = nodeID;
    const threshold = numericOf(member(shared, "recordingConditionThreshold"));
    if (threshold !== undefined) {
      session.setThreshold(threshold);
    }
    sendInit(nodeID);
    if (status.isBuffering) {
      session.flush();
    }
    if (member(shared, "confirmed")) {
      session.confirm(recordingID, sessionID);
    }
    if (version !== 1) {
      isLinked = true;
    } else if (!isPolling) {
      isPolling = true;
      every(signal, settings.connectedTabCheckInterval, () => {
        if (!status.isDisabled && !status.isUnloaded) {
          toParent({
            activity: {
              hasActivity: info.hasActivity,
              lastActivity: info.lastActivityTime,
              sessionID: info.sessionID,
            },
            type: "CROSS_ORIGIN_ACTIVITY",
          });
        }
      });
    }
  };
  const receiveActivity = (message: Item, source: Window, origin: string) => {
    if (status.isInactive || (mode !== "cross-origin" && !canMergeChildren())) {
      return;
    }
    const activity = member(message, "activity");
    const lastActivity = numericOf(member(activity, "lastActivity")) ?? 0;
    const hasActivity = member(activity, "hasActivity") === true;
    const { recordingID } = info;
    if (known.get(source)?.version === latestVersion) {
      const shared = session.share({
        hasActivity,
        lastActivity,
        recordingID,
        sessionID: info.sessionID,
      });
      for (const { element, isLinked: isKnown } of host?.frames() ?? []) {
        const target = element.contentWindow;
        if (
          target &&
          isKnown &&
          target !== source &&
          known.get(target)?.version === latestVersion
        ) {
          toChild(target, {
            activity: { ...shared },
            type: "CROSS_ORIGIN_ACTIVITY",
          });
        }
      }
      return;
    }
    const sessionID =
      numericOf(member(activity, "sessionID")) ?? info.sessionID;
    const shared = session.share({
      hasActivity,
      lastActivity,
      recordingID,
      sessionID,
    });
    const isBehind =
      shared.lastActivity !== lastActivity || shared.sessionID !== sessionID;
    if (isBehind && source !== window.parent) {
      post(
        source,
        { activity: { ...shared }, type: "CROSS_ORIGIN_ACTIVITY" },
        origin
      );
    }
  };
  const receive = (message: Item, source: Window, origin: string) => {
    switch (member(message, "type")) {
      case "CROSS_ORIGIN_ACTIVITY": {
        receiveActivity(message, source, origin);
        break;
      }
      case "LR_IFRAME_CHILD_SDK_INIT": {
        const frame = canMergeOrigin(origin) ? frameOf(source) : undefined;
        if (frame) {
          shareSession(frame);
        }
        break;
      }
      case "LR_IFRAME_RECEIVE_SESSION_INFO": {
        // Only the page around this frame can name its session.
        if (source === window.parent) {
          receiveSession(message, origin);
        }
        break;
      }
      case "LR_INIT_IFRAME": {
        if (!host) {
          break;
        }
        if (member(message, "isCrossDomain")) {
          receiveForeignInit(message, source, origin);
        } else {
          receiveInit(message, source);
        }
        break;
      }
      case "RECORDING_STATUS": {
        const recordingID = stringOf(member(message, "recordingID"));
        const sessionID = numericOf(member(message, "sessionID"));
        if (
          member(message, "status") &&
          recordingID !== undefined &&
          sessionID !== undefined
        ) {
          session.confirm(recordingID, sessionID);
        }
        break;
      }
      case "RETRY_LR_IFRAME_INIT": {
        if (mode) {
          announce();
        }
        break;
      }
      default: {
        break;
      }
    }
  };
  const remember = (message: Item, source: Window, origin: string) => {
    const type = member(message, "type");
    const isChildInit = type === "LR_IFRAME_CHILD_SDK_INIT";
    const isForeign =
      isChildInit ||
      (type === "LR_INIT_IFRAME" &&
        member(message, "isCrossDomain") === true &&
        member(message, "version") === latestVersion);
    const version = isChildInit
      ? latestVersion
      : (numericOf(member(message, "version")) ?? 1);
    if (source !== window.parent && (origin !== location.origin || isForeign)) {
      hasForeignChild = true;
    }
    if (!known.has(source)) {
      addDebugLog(`first message from a frame of ${origin} (v${version})`);
    }
    known.set(source, { origin, version });
  };
  const isAllowed = (origin: string) => {
    if (mode === "same-origin") {
      return origin === location.origin;
    }
    return origin === location.origin || canMergeOrigin(origin);
  };
  const onMessage = ({ data, origin, source }: MessageEvent<Item>) => {
    const type = stringOf(member(data, "type"));
    // SAFETY: Only windows have a self reference, which stays readable across origins.
    const sender = source && "self" in source ? (source as Window) : undefined;
    if (
      status.isUnloaded ||
      !type ||
      !messageTypes.has(type) ||
      !sender ||
      sender === window
    ) {
      return;
    }
    const theirs = member(data, "appID");
    if (!isAllowed(origin) || (isString(theirs) && theirs !== appID)) {
      addDebugLog(`Skip message ${type} from window ${origin}`);
      return;
    }
    if (introductions.has(type)) {
      remember(data, sender, origin);
    }
    addDebugLog(
      `Handle message ${type} from window ${origin} ${JSON.stringify(data)}`
    );
    receive(data, sender, origin);
  };

  const link: SessionLink = {
    isWaiting: mode === "cross-origin",
    onActivity(lastActivity) {
      notify({
        activity: {
          hasActivity: info.hasActivity,
          lastActivity,
          sessionID: info.sessionID,
        },
        type: "CROSS_ORIGIN_ACTIVITY",
      });
    },
    onNewSession() {
      isLinked = false;
      if (mode && !isJoining) {
        sendInit();
      }
    },
    onRecordingStatus(recordingID, sessionID, value) {
      notify({
        recordingID,
        sessionID,
        status: value,
        type: "RECORDING_STATUS",
      });
    },
    onStart() {
      if (!mergeIframes) {
        return;
      }
      window.addEventListener(
        "message",
        (event) => guarded(() => onMessage(event)),
        { signal }
      );
      if (mode === "same-origin") {
        const id = ownFrameID();
        if (!info.iframeID || info.iframeID !== id) {
          later(signal, 0, announce);
        }
      } else if (mode) {
        announce();
        later(signal, settings.activeUserPingTimeout, () => {
          if (parentOrigin === undefined && status.isBuffering) {
            addStateLog(
              "Cross-Origin iframe parent did not respond, flushing buffered events"
            );
            session.flush();
          }
        });
      }
    },
  };
  return {
    link,
    mode,
    /** Offer the session to a frame that was added to the page. */
    offer(frame: FrameNode) {
      if (host && canMergeWindow(frame.element.contentWindow)) {
        shareSession(frame);
      }
    },
    /** Tell the frames of a new snapshot about the session. */
    register(next: FrameHost) {
      if (!mergeIframes) {
        return;
      }
      host = next;
      for (const frame of next.frames()) {
        const target = frame.element.contentWindow;
        if (target && !frame.isLinked) {
          if (canMergeWindow(target)) {
            shareSession(frame);
          } else {
            toChild(target, { type: "RETRY_LR_IFRAME_INIT" });
          }
        }
      }
    },
    unregister() {
      host = undefined;
    },
  };
};
export type Frames = ReturnType<typeof createFrames>;
