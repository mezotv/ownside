import type { Hub } from "./hub.js";
import { watchHistory } from "./instrument-history.js";
import type { Integration } from "./options.js";
import { combineScopes } from "./scope.js";
import { closeSession, createSession, updateSession } from "./session.js";
import type { SessionUpdate } from "./session.js";

const currentSession = (hub: Hub) =>
  hub.scope.getSession() ?? hub.isolationScope.getSession();

const sendCurrent = (hub: Hub) => {
  const session = currentSession(hub);
  if (session) {
    hub.client?.captureSession(session);
  }
};
export const endSession = (hub: Hub) => {
  const session = currentSession(hub);
  if (session) {
    closeSession(session);
  }
  sendCurrent(hub);
  hub.isolationScope.setSession();
};
/** Send the current state of the session. */
export const captureSession = (hub: Hub, end = false) => {
  if (end) {
    endSession(hub);
  } else {
    sendCurrent(hub);
  }
};
export const startSession = (hub: Hub, context: SessionUpdate = {}) => {
  const { user } = combineScopes([hub.isolationScope, hub.scope]);
  const session = createSession({
    user,
    userAgent: navigator.userAgent,
    ...context,
  });
  const previous = hub.isolationScope.getSession();
  if (previous?.status === "ok") {
    updateSession(previous, { status: "exited" });
  }
  endSession(hub);
  hub.isolationScope.setSession(session);
  return session;
};

/** Run once the browser is idle, or at once when the page is being hidden. */
export const whenIdleOrHidden = (hub: Hub, task: () => void) => {
  const { signal } = hub;
  const finished = new AbortController();
  const run = () => {
    if (!finished.signal.aborted && !signal.aborted) {
      finished.abort();
      task();
    }
  };
  if (document.visibilityState === "hidden") {
    run();
    return;
  }
  const idle: typeof requestIdleCallback | undefined =
    globalThis.requestIdleCallback;
  const cancel = idle
    ? (
        (handle) => () =>
          cancelIdleCallback(handle)
      )(idle(run))
    : (
        (handle) => () =>
          clearTimeout(handle)
      )(setTimeout(run, 0));
  const options = { capture: true, signal: finished.signal };
  const onHidden = () => {
    if (document.visibilityState === "hidden") {
      run();
    }
  };
  document.addEventListener("visibilitychange", onHidden, options);
  addEventListener("pagehide", run, options);
  hub.onDispose(() => {
    finished.abort();
    cancel();
  });
};

/** Count a visit for release health. Without a release nothing is sent. */
export const browserSessionIntegration = (
  options: { lifecycle?: "page" | "route" } = {}
): Integration => ({
  name: "BrowserSession",
  setup({ hub }) {
    hub.topics.once("browser-session", () => {
      startSession(hub, { ignoreDuration: true });
      let sent = false;
      whenIdleOrHidden(hub, () => {
        if (!sent) {
          captureSession(hub);
          sent = true;
        }
      });
      let previous = hub.isolationScope.getUser();
      hub.isolationScope.addScopeListener((scope) => {
        const user = scope.getUser();
        const changed =
          previous.id !== user.id || previous.ip_address !== user.ip_address;
        previous = user;
        if (changed && sent) {
          captureSession(hub);
        }
      });
      if (options.lifecycle === "route") {
        watchHistory(hub, () => {
          startSession(hub, { ignoreDuration: true });
          captureSession(hub);
          sent = true;
        });
      }
    });
  },
});
