import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf } from "./data.js";
import type { Services } from "./services.js";
import { button } from "./ui.js";
import { microphones, openAudio } from "./voice-audio.js";
import type { CallAudio } from "./voice-audio.js";

const hungUp = "user-hung-up";
const place = ["fin_voice", "fin_voice"] as const;
const microphoneCodes = new Map([
  ["DevicesNotFoundError", "no-microphone"],
  ["NotAllowedError", "permission-denied"],
  ["NotFoundError", "no-microphone"],
  ["NotReadableError", "mic-unavailable"],
  ["SecurityError", "permission-denied"],
  ["TrackStartError", "mic-unavailable"],
]);
const microphoneProblems = new Set([
  "mic-unavailable",
  "no-microphone",
  "permission-denied",
  "permission-unsupported",
]);

const codeOf = (name: string) => microphoneCodes.get(name) ?? "unknown";

export interface CallHandlers {
  /** The call is over. The conversation holds what was said. */
  ended: (conversation: string | undefined) => void;
  show: (...nodes: Node[]) => void;
}

/** Talk to the workspace's bot. The conversation goes on in writing afterwards. */
export const createVoiceCall = (
  { labels, metrics, session, signal }: Services,
  { ended, show }: CallHandlers
) => {
  let audio: CallAudio | undefined;
  let conversation: string | undefined;
  let finish: AbortController | undefined;
  let muted = false;
  let connectedAt: number | undefined;

  const facts = (): Fields =>
    conversation ? { conversationId: conversation } : {};
  const status = element("p", { role: "status" });
  const words = element("div", { "aria-live": "polite", class: "rich" });

  const close = () => {
    finish?.abort();
    finish = undefined;
    void audio?.close();
    audio = undefined;
  };
  const stop = (reason: string) => {
    if (!finish) {
      return;
    }
    close();
    metrics.add(["call_ended", "fin_voice_call", ...place], {
      ...facts(),
      reason,
      ...(connectedAt !== undefined && {
        durationMs: Math.round(performance.now() - connectedAt),
      }),
    });
    ended(conversation);
  };
  const fail = (code: string) => {
    if (!finish) {
      return;
    }
    close();
    metrics.add(["errored", "fin_voice_call", ...place], { ...facts(), code });
    if (microphoneProblems.has(code)) {
      metrics.add(["denied", "fin_voice_mic_permission", ...place], {
        ...facts(),
        code,
      });
    }
    show(
      element(
        "p",
        { role: "alert" },
        microphoneProblems.has(code)
          ? labels.microphoneDenied
          : labels.callFailed
      ),
      button(
        labels.retry,
        () => {
          metrics.add(["clicked", "fin_voice_retry", ...place], {
            ...facts(),
            priorCode: code,
          });
          // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
          void begin();
        },
        "primary"
      ),
      button(labels.cancel, () => {
        metrics.add(["clicked", "fin_voice_dismiss", ...place], {
          ...facts(),
          priorCode: code,
        });
        ended(conversation);
      })
    );
  };

  const choose = async (device: string) => {
    try {
      await audio?.switchTo(device);
      metrics.add(["switched", "fin_voice_mic_device", ...place], facts());
    } catch (error) {
      metrics.add(["failed", "fin_voice_mic_device_switch", ...place], {
        ...facts(),
        error_code: codeOf(error instanceof Error ? error.name : ""),
      });
    }
  };
  /** A choice of microphones, when there is more than one. */
  const picker = async (node: HTMLElement) => {
    const devices = await microphones();
    if (devices.length < 2) {
      return;
    }
    const select = element(
      "select",
      { "aria-label": labels.microphone },
      ...devices.map(({ deviceId, label }) =>
        element("option", { value: deviceId }, label)
      )
    );
    select.addEventListener("pointerdown", () =>
      metrics.add(["opened", "fin_voice_mic_picker", ...place], facts())
    );
    select.addEventListener("change", () => {
      void choose(select.value);
    });
    node.append(select);
  };
  const draw = () => {
    const mute = button(labels.mute, () => {
      if (connectedAt === undefined) {
        return;
      }
      muted = !muted;
      audio?.setMuted(muted);
      mute.textContent = muted ? labels.unmute : labels.mute;
      metrics.add(["toggled", "fin_voice_mute", ...place], {
        ...facts(),
        muted,
      });
    });
    const devices = element("div", { class: "question" });
    words.replaceChildren();
    status.textContent = labels.callConnecting;
    show(
      status,
      words,
      devices,
      element(
        "div",
        { class: "inline" },
        mute,
        button(labels.callEnd, () => stop(hungUp), "primary")
      )
    );
    return devices;
  };

  const connect = (
    address: string,
    token: Value,
    started: number,
    lifetime: AbortSignal
  ) => {
    const socket = new WebSocket(address);
    let reason: string | undefined;
    const send = (event: string, extra: Fields) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            direction: "client",
            event,
            event_id: crypto.randomUUID(),
            timestamp: Date.now(),
            ...extra,
          })
        );
      }
    };
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- It writes to the window of this call.
    const say = (value: Value) => {
      const text = textOf(value);
      if (text) {
        words.append(element("p", {}, text));
      }
    };
    const handlers = new Map<string, (frame: Fields) => void>([
      [
        "clear",
        () => {
          audio?.silence();
          status.textContent = labels.callListening;
        },
      ],
      [
        "error",
        ({ error_code: code, error_type: type }) => {
          const harmless =
            type === "invalid_request_error" &&
            code === "item_create_duplicate_item_id";
          if (!harmless) {
            fail("server");
          }
        },
      ],
      [
        "escalate_to_human",
        () => {
          reason = "escalated";
          metrics.add(["escalated", "fin_voice_call", ...place], facts());
          stop(reason);
        },
      ],
      [
        "fin_transcript_item_done",
        ({ transcript }) => {
          say(transcript);
          status.textContent = labels.callListening;
        },
      ],
      [
        "media",
        ({ mark, media }) => {
          const payload = textOf(fieldsOf(media).payload);
          if (!payload) {
            return;
          }
          if (connectedAt === undefined) {
            connectedAt = performance.now();
            metrics.add(["connected", "fin_voice_call", ...place], {
              ...facts(),
              connect_latency_ms: Math.round(connectedAt - started),
            });
          }
          status.textContent = labels.callSpeaking;
          const name = textOf(mark);
          audio?.play(payload, () => {
            if (name) {
              send("mark", { mark: { name } });
            }
          });
        },
      ],
      ["user_transcript_item", ({ transcript }) => say(transcript)],
    ]);

    socket.addEventListener(
      "open",
      () => {
        send("start", {
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          start: {
            streamSid: `stream_${crypto.randomUUID()}`,
            greeting: "",
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            vadSettings: {
              threshold: 0.5,
              prefixPaddingMs: 300,
              silenceDurationMs: 500,
              createResponse: false,
              interruptResponse: true,
            },
            pipeline: "default",
            token,
          },
        });
        audio?.record((payload) =>
          send("media", { media: { payload, timestamp: Date.now() } })
        );
      },
      { signal: lifetime }
    );
    socket.addEventListener(
      "message",
      ({ data: frame }: MessageEvent<Value>) => {
        const event = parseFields(textOf(frame)) ?? {};
        handlers.get(textOf(event.event) ?? "")?.(event);
      },
      { signal: lifetime }
    );
    socket.addEventListener("error", () => fail("network"), {
      signal: lifetime,
    });
    socket.addEventListener(
      "close",
      ({ wasClean }) => {
        if (wasClean) {
          stop("completed");
        } else {
          fail("network");
        }
      },
      { signal: lifetime }
    );
    lifetime.addEventListener("abort", () => socket.close(1000), {
      once: true,
    });
  };

  const begin = async () => {
    close();
    const controller = new AbortController();
    finish = controller;
    const lifetime = AbortSignal.any([signal, controller.signal]);
    connectedAt = undefined;
    muted = false;
    const devices = draw();
    metrics.add(["requesting", "fin_voice_mic_permission", ...place], facts());
    const started = performance.now();
    const answer = await session.read(
      "/voice/connect",
      conversation ? { conversation_id: conversation } : {}
    );
    if (lifetime.aborted) {
      return;
    }
    const address = textOf(answer?.ws_url) ?? "";
    if (!answer || !address.startsWith("wss://")) {
      fail("connect-failed");
      return;
    }
    conversation = idOf(answer.conversation_id) || conversation;
    try {
      const opened = await openAudio(lifetime);
      if (lifetime.aborted) {
        void opened.close();
        return;
      }
      audio = opened;
    } catch (error) {
      if (lifetime.aborted) {
        return;
      }
      fail(codeOf(error instanceof Error ? error.name : ""));
      return;
    }
    void picker(devices);
    connect(address, answer.token, started, lifetime);
  };
  signal.addEventListener("abort", close, { once: true });

  return {
    get active() {
      return finish !== undefined;
    },
    /** End the call without opening its conversation. */
    leave() {
      if (finish) {
        close();
        metrics.add(["call_ended", "fin_voice_call", ...place], {
          ...facts(),
          reason: hungUp,
        });
      }
    },
    start() {
      conversation = undefined;
      metrics.add([
        "clicked",
        "fin_voice_start_button",
        "composer",
        "composer",
      ]);
      void begin();
    },
  };
};
