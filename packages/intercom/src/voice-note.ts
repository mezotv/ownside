import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Composer } from "@ownside/widget/composer";

import type { Services } from "./services.js";

const longest = 120_000;
const largest = 10_485_760;
const source = "voice_note_recording";
const extensions = new Map([
  ["audio/mp4", "m4a"],
  ["audio/ogg", "ogg"],
  ["audio/webm", "webm"],
]);

const supported = () =>
  "MediaRecorder" in window &&
  navigator.mediaDevices?.getUserMedia !== undefined;
const release = (stream: MediaStream) => {
  for (const track of stream.getTracks()) {
    track.stop();
  }
};
const refused = async () => {
  const state = await quietly(
    navigator.permissions.query({ name: "microphone" })
  );
  return state?.state === "denied";
};

/** Let the visitor speak a message, which the service turns into text. */
export const addVoiceNotes = (
  { data, labels, metrics, session, signal }: Services,
  composer: Composer,
  notice: (text: string) => void
) => {
  let recorder: MediaRecorder | undefined;
  let sending: AbortController | undefined;
  let allowed = supported();
  let wanted = false;
  /** Counts the recordings that were asked for or thrown away. */
  let turn = 0;

  // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
  const tool = composer.addTool(labels.recordStart, "●", () => press());
  const show = (label: string, glyph: string) => {
    tool.setAttribute("aria-label", label);
    tool.title = label;
    tool.firstElementChild?.replaceChildren(glyph);
  };
  const place = () => {
    tool.hidden = !(wanted && allowed);
  };
  const check = async () => {
    if (allowed && (await refused())) {
      allowed = false;
      place();
    }
  };

  const transcribe = async (recording: Blob) => {
    if (recording.size > largest) {
      metrics.add(["exceeded", "voice_note_file_size"], {
        file_size_kb: Math.round(recording.size / 1024),
      });
      notice(labels.recordingTooLarge);
      return;
    }
    const controller = new AbortController();
    sending = controller;
    show(labels.recordCancel, "×");
    const facts = { blob_size: recording.size, mime_type: recording.type };
    metrics.add(["started", "voice_transcription"], facts);
    const [type = ""] = recording.type.split(";");
    const name = `voice-note-${Date.now()}.${extensions.get(type) ?? "webm"}`;
    const form = new FormData();
    form.append("audio", recording, name);
    form.append(
      "upload",
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      JSON.stringify({
        size_in_bytes: recording.size,
        content_type: recording.type,
        file_name: name,
      })
    );
    const answer = await quietly(
      session.sendForm("/conversations/transcribe", form, controller.signal)
    );
    if (controller.signal.aborted || signal.aborted) {
      return;
    }
    sending = undefined;
    show(labels.recordStart, "●");
    const text = textOf(fieldsOf(answer?.value).text);
    if (!answer?.ok || text === undefined) {
      metrics.add(["error", "voice_transcription_error"], {
        message: answer ? `HTTP ${answer.status}` : "Network error",
      });
      notice(labels.recordingFailed);
      return;
    }
    metrics.add(["success", "voice_transcription"], facts);
    composer.insert(text);
    composer.focus();
  };

  const stop = () => {
    if (recorder?.state === "recording") {
      recorder.stop();
    }
  };
  const record = async () => {
    turn += 1;
    const own = turn;
    const stream = await quietly(
      navigator.mediaDevices.getUserMedia({ audio: true })
    );
    if (stream && (own !== turn || signal.aborted)) {
      // The visitor went on while the browser asked for the microphone.
      release(stream);
      return;
    }
    if (!stream) {
      metrics.add(["denied", "voice_recording_permission"], {
        source: "voice_recording_button",
      });
      notice(labels.microphoneDenied);
      return;
    }
    const pieces: Blob[] = [];
    let current: MediaRecorder;
    try {
      current = new MediaRecorder(stream);
      current.start();
    } catch {
      release(stream);
      notice(labels.recordingFailed);
      return;
    }
    recorder = current;
    const cancelLimit = later(signal, longest, () => {
      metrics.add(["exceeded", "voice_note_max_duration"], {
        max_duration_seconds: longest / 1000,
      });
      stop();
    });
    current.addEventListener("dataavailable", ({ data: piece }) => {
      if (piece.size) {
        pieces.push(piece);
      }
    });
    current.addEventListener("stop", () => {
      cancelLimit();
      release(stream);
      if (recorder === current) {
        recorder = undefined;
        // Intercom's script reports no length, because it stops its clock first.
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        metrics.add(["stopped", source], { source, duration: 0 });
        void transcribe(new Blob(pieces, { type: current.mimeType }));
      }
    });
    metrics.add(["started", source], { source });
    show(labels.recordStop, "■");
  };
  const press = () => {
    notice("");
    if (sending) {
      sending.abort();
      sending = undefined;
      metrics.add(["cancelled", "voice_transcription_cancelled_by_user"], {
        source: "voice_transcription_cancelled_by_user",
      });
      show(labels.recordStart, "●");
    } else if (recorder) {
      stop();
    } else {
      void record();
    }
  };
  /** Throw away what was recorded. */
  const discard = () => {
    turn += 1;
    const current = recorder;
    recorder = undefined;
    if (current?.state === "recording") {
      current.stop();
    }
    sending?.abort();
    sending = undefined;
    show(labels.recordStart, "●");
  };
  signal.addEventListener("abort", discard, { once: true });
  place();

  return {
    discard,
    /** Show the button when the workspace allows it. */
    refresh() {
      const settings = fieldsOf(data.open.attachment_settings);
      wanted = settings.conversation_voice_notes_enabled === true;
      place();
      if (wanted) {
        void check();
      }
    },
  };
};
