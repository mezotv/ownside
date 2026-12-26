import { later } from "@ownside/core/client";
import { parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Item } from "./items.js";
import type { Settings } from "./options.js";
import type { Pending } from "./pending.js";
import type { Session } from "./session.js";

const relayVersion = "2026.10.0";
const keepaliveLimit = 32_768;
const longestDelay = 30_000;
const jitter = 500;
const requestTimeout = 2000;

interface NativeWindow {
  /** The request class from before a recorder wrapped it. */
  _lrXMLHttpRequest?: typeof XMLHttpRequest;
}
// SAFETY: The loader stores the native class under this optional name.
const requestClass = () =>
  (window as Window & NativeWindow)._lrXMLHttpRequest ?? XMLHttpRequest;

interface Reply {
  body: string;
  maxInterval?: number | undefined;
  maxSize?: number | undefined;
  status: number;
}
const failed: Reply = { body: "", status: 0 };
/** Settings, triggers and guides take much less. */
const longestReply = 5_000_000;

const sendWhile = (
  permission: AbortSignal,
  request: XMLHttpRequest,
  body: Uint8Array<ArrayBuffer> | string
) => {
  if (permission.aborted) {
    request.abort();
    return;
  }
  const cancel = () => request.abort();
  permission.addEventListener("abort", cancel, { once: true });
  request.addEventListener("loadend", () =>
    permission.removeEventListener("abort", cancel)
  );
  request.send(body);
};
const send = (
  permission: AbortSignal,
  url: string,
  body: Uint8Array<ArrayBuffer> | string,
  type = "application/octet-stream",
  timeout = 0
) => {
  const { promise, resolve } = Promise.withResolvers<Reply>();
  const request = new (requestClass())();
  const limit = (name: string) => {
    const value = Math.trunc(Number(request.getResponseHeader(name) ?? ""));
    return value > 0 ? value : undefined;
  };
  request.open("POST", url, true);
  request.setRequestHeader("X-LogRocket-Relay-Version", relayVersion);
  request.setRequestHeader("Content-Type", type);
  request.timeout = timeout;
  request.addEventListener("load", () => {
    resolve({
      body: request.responseText,
      maxInterval: limit("x-logrocket-upload-max-interval"),
      maxSize: limit("x-logrocket-upload-max-size"),
      status: request.status,
    });
  });
  const checkSize = ({ loaded }: ProgressEvent) => {
    if (loaded > longestReply) {
      // Browsers can report progress once more while they abort.
      request.removeEventListener("progress", checkSize);
      // A request that has just ended reports no abort.
      resolve(failed);
      request.abort();
    }
  };
  request.addEventListener("progress", checkSize);
  for (const outcome of ["abort", "error", "timeout"]) {
    request.addEventListener(outcome, () => resolve(failed));
  }
  sendWhile(permission, request, body);
  return promise;
};
/** Send diagnostics. Nobody waits for the reply. */
export const sendReport = (
  url: string,
  permission: AbortSignal,
  report: Fields
) => {
  const request = new (requestClass())();
  request.open("POST", url);
  request.setRequestHeader("Content-Type", "application/json");
  request.timeout = requestTimeout;
  sendWhile(permission, request, JSON.stringify(report));
};

export interface UploaderHooks {
  /** Server settings and triggers. False keeps the uploaded events for another try. */
  onRelay: (messages: Item[]) => boolean;
  /** An upload has finished, for the current session or an earlier one. */
  onComplete: (isCurrent: boolean) => void;
  onDelivered: () => void;
  /** Recording cannot go on. The reason is a stable code. */
  onShutdown: (
    reason: string,
    message?: [level: "error" | "warn", text: string]
  ) => void;
  /** Extra query parameters, such as the user ID. */
  params: () => Fields;
}
interface UploaderOptions {
  appID: string;
  hooks: UploaderHooks;
  isNative: () => boolean;
  onAcknowledged: (
    session: { recordingID: string; sessionID: number },
    seqID: number
  ) => void;
  pending: Pending;
  /** Cancels requests on their way. `signal` also ends when the page is cached. */
  permission: AbortSignal;
  session: Session;
  settings: Settings;
  signal: AbortSignal;
}

/** Deliver encoded events and apply the instructions that come back. */
export const createUploader = ({
  appID,
  hooks,
  isNative,
  onAcknowledged,
  pending,
  permission,
  session,
  settings,
  signal,
}: UploaderOptions) => {
  const { info, status } = session;
  let relayCalls = 0;
  let sendErrors = 0;
  let connectionErrors = 0;
  let batchErrors = 0;
  let relayTimeouts = 0;
  let maxSize = settings.maxBufferedBytes;
  let maxDelay = longestDelay;
  let multiplier = 1;
  let nextUpload = 0;
  let isSending = false;
  let isLoopSending = false;
  let relay: Promise<void> | undefined;

  const isProbing = () => sendErrors >= 2;
  const schedule = (isSuccess: boolean) => {
    multiplier = isSuccess
      ? Math.max(1, multiplier - 2)
      : Math.min(
          Math.ceil(maxDelay / settings.uploadTimeInterval),
          multiplier + 1
        );
    nextUpload =
      Date.now() +
      Math.min(maxDelay, settings.uploadTimeInterval * multiplier) +
      jitter * Math.random();
  };
  schedule(true);

  const address = (
    recordingID: string,
    sessionID: number,
    extra: Fields,
    isProbe = isProbing()
  ) => {
    const recorded = session.statusOf(recordingID, sessionID);
    const flag = recorded ? "t" : "f";
    const triggered = info.triggeredSessions.join(",");
    const params: [string, Value][] = [
      ["a", appID],
      ["r", recordingID],
      ["t", info.tabID],
      ["s", sessionID],
      ...Object.entries(extra),
      ["rs", `${sessionID},${recorded === undefined ? "u" : flag}`],
      isProbe ? ["hp", "t"] : ["ts", triggered || undefined],
      ["ct", info.recordingConditionThreshold || undefined],
      ["wv", isNative() ? "t" : undefined],
    ];
    const query = params
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
      .join("&");
    return `${settings.serverURL}?${query}`;
  };
  const applyReply = (reply: Reply, isCurrent: boolean) => {
    let isAccepted = true;
    const hasMessages =
      reply.status === 201 || (reply.status === 200 && reply.body[0] === "[");
    if (isCurrent && hasMessages) {
      const messages = parseValue(reply.body);
      if (Array.isArray(messages)) {
        isAccepted = hooks.onRelay(messages);
      } else {
        hooks.onShutdown("", [
          "warn",
          "LogRocket could not understand the server response: no session recorded.",
        ]);
      }
    }
    maxDelay = reply.maxInterval ?? maxDelay;
    maxSize = reply.maxSize ?? maxSize;
    return isAccepted;
  };
  const checkRefusal = ({ body, status: code }: Reply) => {
    if (code >= 400 && code < 500) {
      const names = new Map([
        [401, "licenseExpired"],
        [413, "payloadTooLarge"],
      ]);
      const reason = names.get(code) ?? `status-${code}`;
      hooks.onShutdown(reason, ["warn", `LogRocket: ${reason}. Disabling ...`]);
    } else if (code === 503) {
      const isPlanned = body === '"maintenance"';
      hooks.onShutdown(isPlanned ? "serverMaintenance" : "serverUnavailable", [
        "warn",
        `LogRocket: ${isPlanned ? "serverMaintenance" : "service unavailable"}. Disabling ...`,
      ]);
    }
  };
  const trackConnection = (
    { body, status: code }: Reply,
    wasProbe: boolean
  ) => {
    if (code === 500 && body === "Unable to retrieve app configuration.") {
      relayTimeouts += 1;
    } else if (code === 500 && body === "Incomplete first batch.") {
      batchErrors += 1;
    } else if (code === 0 || code >= 500) {
      sendErrors += 1;
    } else {
      batchErrors = 0;
      sendErrors = 0;
    }
    if (code === 0) {
      connectionErrors = wasProbe ? 0 : connectionErrors + 1;
    } else if (!wasProbe) {
      connectionErrors = 0;
    }
    if (connectionErrors >= 6) {
      hooks.onShutdown("blocked");
    } else if (batchErrors >= 5) {
      hooks.onShutdown("incompleteFirstBatch");
    }
  };
  const isWorthSending = () => {
    if (pending.hasSeveral) {
      return true;
    }
    if (pending.isBackgroundOnly) {
      return false;
    }
    const isActiveFrame =
      window.parent !== window &&
      settings.mergeIframes &&
      Date.now() - info.lastActivityTime < settings.activeUserPingTimeout;
    return pending.count >= 5 || pending.hasUrgent || isActiveFrame;
  };
  const takeUpload = () => {
    const { recordingID, sessionID } = info;
    if (isProbing()) {
      return {
        bytes: new Uint8Array(),
        count: 0,
        session: { recordingID, sessionID },
      };
    }
    if (pending.size > settings.maxBufferedBytes) {
      hooks.onShutdown(relayTimeouts > 0 ? "relayTimeouts" : "pendingEvents", [
        "error",
        relayTimeouts > 0
          ? "LogRocket: the settings of the application never arrived. Recording stops."
          : "LogRocket: too many events wait for upload. Recording stops.",
      ]);
      return;
    }
    return pending.take(maxSize);
  };
  const upload = async (isForced: boolean) => {
    if (!isForced && !isWorthSending()) {
      return true;
    }
    const batch = takeUpload();
    if (status.isDisabled || !batch || relayCalls > 0) {
      return true;
    }
    const { recordingID, sessionID } = batch.session;
    const seqID = info.sentSeqID + batch.count;
    const reply = await send(
      permission,
      address(recordingID, sessionID, hooks.params()),
      batch.bytes
    );
    if (signal.aborted) {
      return true;
    }
    const isCurrent =
      info.recordingID === recordingID && info.sessionID === sessionID;
    const isAccepted = applyReply(reply, isCurrent);
    const isSuccess = reply.status >= 200 && reply.status < 300;
    if (isSuccess && !status.isDisabled && isAccepted) {
      if (isCurrent) {
        info.sentSeqID = seqID;
        onAcknowledged(batch.session, seqID);
      }
      pending.confirm(batch.session, batch.count);
      if (isCurrent) {
        hooks.onDelivered();
      }
    }
    checkRefusal(reply);
    trackConnection(reply, isProbing());
    hooks.onComplete(isCurrent);
    return isSuccess;
  };
  const isPermitted = () =>
    !settings.shouldSendData || settings.shouldSendData();
  const isAllowed = () =>
    !status.didSetupFilters ||
    Boolean(info.lookbackEnabled || session.current());
  const attempt = async (isForced = false) => {
    if (isSending || !isAllowed() || (!isForced && Date.now() < nextUpload)) {
      return;
    }
    isSending = true;
    isLoopSending = !isForced;
    try {
      schedule(isPermitted() ? await upload(isForced) : true);
    } finally {
      isSending = false;
      isLoopSending = false;
    }
  };

  const askRelay = async (isStale: () => boolean) => {
    relayCalls += 1;
    try {
      const reply = await send(
        permission,
        address(info.recordingID, info.sessionID, { ro: "t", st: "web" }),
        new Uint8Array()
      );
      if (!signal.aborted && !isStale()) {
        applyReply(reply, true);
      }
    } finally {
      relayCalls -= 1;
    }
  };

  return {
    /** Ask the server which settings and triggers apply to this session. */
    fetchRelay(isStale: () => boolean) {
      if (!status.isDisabled) {
        relay = askRelay(isStale);
      }
    },
    /** Send what is pending now instead of at the next interval. */
    async flush() {
      await relay;
      await attempt(true);
    },
    get hasErrors() {
      return sendErrors > 0;
    },
    isLoopSending: () => isLoopSending,
    /** Send JSON to an endpoint next to the ingestion one. */
    async request(path: string, body: Fields, timeout: number) {
      const url = new URL(settings.serverURL, location.href);
      const base = url.pathname
        .replace(/\/+$/u, "")
        .replace(/\/(?:i|v1\/ingest)$/u, "");
      url.pathname = `${base}${path}`;
      url.search = `?${new URLSearchParams({ a: appID })}`;
      url.hash = "";
      const reply = await send(
        permission,
        url.href,
        JSON.stringify(body),
        "application/json",
        timeout
      );
      return reply.status >= 200 && reply.status < 300
        ? parseValue(reply.body)
        : undefined;
    },
    /** Send what fits into one request that outlives the page. */
    sendLast() {
      if (
        status.isDisabled ||
        info.sentSeqID <= 0 ||
        !isAllowed() ||
        !isPermitted() ||
        !("keepalive" in Request.prototype)
      ) {
        return;
      }
      const batch = pending.take(keepaliveLimit, false);
      if (!batch) {
        return;
      }
      const { recordingID, sessionID } = batch.session;
      const url = address(
        recordingID,
        sessionID,
        { ...hooks.params(), rv: relayVersion },
        false
      );
      const deliver = async () => {
        try {
          await fetch(url, {
            body: batch.bytes,
            credentials: "omit",
            keepalive: true,
            method: "POST",
            mode: "cors",
            signal: permission,
          });
        } catch {
          // The next page of this tab sends the events again.
        }
      };
      void deliver();
    },
    start() {
      const loop = () => {
        void attempt();
        if (!status.isUnloaded) {
          later(signal, settings.runLoopInterval, loop);
        }
      };
      later(signal, settings.runLoopInterval, loop);
    },
  };
};
export type Uploader = ReturnType<typeof createUploader>;
