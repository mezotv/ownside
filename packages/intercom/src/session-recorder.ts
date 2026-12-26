import { every } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { openModal } from "@ownside/widget/modal";

import { codeOf } from "./errors.js";
import { createCapture } from "./recorder-capture.js";
import type { Capture } from "./recorder-capture.js";
import type { Services } from "./services.js";
import { button } from "./ui.js";

const parameter = "intercom_session_recording";
const tokenFormat = /^[\w-]+--[a-f\d]{40,128}$/iu;
const origin = "https://js.intercomcdn.com";
const popupPage = `${origin}/session-recorder-popup.html`;
const closedCheck = 500;
const expired = new Set(["token_exhausted", "token_not_found"]);
const messages = {
  end: "intercom-recorder-end",
  ready: "intercom-recorder-popup-ready",
  request: "intercom-recorder-request-bundle",
  subscribe: "intercom-recorder-subscribe",
};
/** The recording page shows this to the support team. */
const leftNotice =
  "The visitor left the page during the recording. Later network traffic and errors are missing.";

interface Grant {
  apiBase: string;
  captureDiagnostics: boolean;
  credential: string;
}

/**
 * Offer to record the screen when a support link asks for it. Intercom's own
 * page records in a new window. This module gives it the messenger's requests.
 */
export const startSessionRecorder = async (
  services: Services,
  ready: Promise<unknown>
) => {
  const { labels, options, overlay, permission, session, signal } = services;
  const token = new URLSearchParams(window.location.search).get(parameter);
  if (options.sessionRecorder !== true || !token || !tokenFormat.test(token)) {
    return;
  }
  let capture: Capture | undefined;
  const ask = (
    label: string,
    content: readonly Node[],
    actions: readonly { label: string; run: () => void }[],
    onDismiss: () => void
  ) => {
    const window = openModal(
      overlay(),
      element(
        "div",
        { class: "rich" },
        element("h2", {}, label),
        ...content,
        element(
          "div",
          { class: "inline" },
          ...actions.map((action, index) =>
            button(
              action.label,
              () => {
                window.dispose();
                action.run();
              },
              index === actions.length - 1 ? "primary" : "secondary"
            )
          )
        )
      ),
      { closeLabel: labels.closeWindow, label, onDismiss, width: 400 }
    );
    signal.addEventListener("abort", window.dispose, { once: true });
  };

  /** Answer the recording page until it ends or closes. */
  const serve = (popup: Window, grant: Grant) => {
    const lifetime = new AbortController();
    const active = AbortSignal.any([signal, lifetime.signal]);
    const ports: MessagePort[] = [];
    const end = () => {
      for (const port of ports) {
        port.close();
      }
      capture?.stop();
      capture = undefined;
      lifetime.abort();
    };
    signal.addEventListener("abort", end, {
      once: true,
      signal: lifetime.signal,
    });
    // The recording page would go on by itself without consent.
    permission.addEventListener("abort", () => popup.close(), { once: true });
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- It reads the capture of this recorder.
    const bundle = (extra: Fields = {}): Fields => ({
      // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
      ...(capture?.take() ?? {
        har: {
          // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
          log: {
            version: "1.2",
            creator: { name: "intercom-session-recorder", version: "1" },
            entries: [],
          },
        },
        consoleLog: [],
        reduxLog: [],
      }),
      ...extra,
    });
    window.addEventListener(
      "message",
      (event: MessageEvent<Value>) => {
        if (event.source !== popup || event.origin !== origin) {
          return;
        }
        const { type } = fieldsOf(event.data);
        const [port] = event.ports;
        if (type === messages.end) {
          end();
        } else if (port && type === messages.ready) {
          // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
          port.postMessage({
            uploadCredential: grant.credential,
            appId: options.appId,
            apiBase: grant.apiBase,
            captureDiagnostics: grant.captureDiagnostics,
          });
          port.close();
        } else if (port && type === messages.subscribe) {
          ports.push(port);
          port.addEventListener("message", (request: MessageEvent<Value>) => {
            if (fieldsOf(request.data).type === messages.request) {
              port.postMessage(bundle());
              end();
            }
          });
          port.start();
        }
      },
      { signal: active }
    );
    window.addEventListener(
      "pagehide",
      () => {
        const left = bundle({ captureNotice: leftNotice });
        for (const port of ports) {
          port.postMessage(left);
        }
        end();
      },
      { signal: active }
    );
    every(active, closedCheck, () => {
      if (popup.closed) {
        end();
      }
    });
  };

  const openPopup = (grant: Grant) => {
    // oxlint-disable-next-line sort-keys -- The recorder receives the fields in this order.
    const facts = { uploadCredential: grant.credential, appId: options.appId };
    const popup = window.open(
      `${popupPage}#${encodeURIComponent(JSON.stringify(facts))}`,
      "_blank"
    );
    if (popup) {
      serve(popup, grant);
    }
    return popup !== null;
  };
  const start = (grant: Grant) => {
    if (openPopup(grant)) {
      return;
    }
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- It ends the capture of this recorder.
    const cancel = () => {
      capture?.stop();
      capture = undefined;
    };
    ask(
      labels.recorderBlocked,
      [element("p", {}, labels.recorderAllow)],
      [
        { label: labels.cancel, run: cancel },
        { label: labels.retry, run: () => start(grant) },
      ],
      cancel
    );
  };
  const offer = (grant: Grant) => {
    const decline = () => {
      void session.read(
        "/session_recorder/sessions/decline",
        { upload_credential: grant.credential },
        { anonymous: true }
      );
    };
    ask(
      labels.recorderTitle,
      [
        element("p", {}, labels.recorderAbout),
        ...(grant.captureDiagnostics
          ? [element("p", {}, labels.recorderDiagnostics)]
          : []),
        element("p", {}, labels.recorderWarning),
      ],
      [
        { label: labels.recorderDecline, run: decline },
        {
          label: labels.recorderAccept,
          run() {
            if (grant.captureDiagnostics) {
              capture = createCapture(session, signal);
            }
            start(grant);
          },
        },
      ],
      decline
    );
  };
  const validate = async () => {
    let refusal = "";
    const answer = await session.read(
      "/session_recorder/sessions/validate",
      { token },
      {
        anonymous: true,
        onFailure(refused) {
          refusal = codeOf(refused);
        },
      }
    );
    const credential = textOf(answer?.upload_credential);
    if (signal.aborted) {
      return;
    }
    if (credential) {
      offer({
        apiBase: session.base(),
        captureDiagnostics: answer?.capture_diagnostics === true,
        credential,
      });
    } else if (expired.has(refusal)) {
      const close = () => {
        capture = undefined;
      };
      ask(
        labels.recorderExpired,
        [element("p", {}, labels.recorderAskAgain)],
        [{ label: labels.closeWindow, run: close }],
        close
      );
    }
  };
  await ready;
  if (!signal.aborted) {
    await validate();
  }
};
