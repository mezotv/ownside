import type { Scope } from "@ownside/widget/scope";

const longest = 90_000;

export const canRecord = () =>
  "MediaRecorder" in globalThis && Boolean(navigator.mediaDevices);

const release = (media: MediaStream | undefined) => {
  for (const track of media?.getTracks() ?? []) {
    track.stop();
  }
};

/** Record a voice message with the microphone. */
export const createVoice = (
  scope: Scope,
  host: {
    onDone: (file: File, seconds: number) => void;
    onState: (recording: boolean) => void;
  }
) => {
  let recorder: MediaRecorder | undefined;
  let starting = false;
  const stop = () => recorder?.stop();
  scope.add(() => {
    const active = recorder;
    recorder = undefined;
    active?.stop();
  });
  const start = async () => {
    starting = true;
    let media: MediaStream | undefined;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
      // The visitor can answer the browser's question after the chat ended.
      if (!scope.active) {
        release(media);
        return;
      }
      const current = new MediaRecorder(media, { audioBitsPerSecond: 64_000 });
      const parts: Blob[] = [];
      const began = Date.now();
      current.addEventListener("dataavailable", ({ data }) => parts.push(data));
      current.addEventListener("stop", () => {
        release(current.stream);
        const wanted = recorder === current;
        recorder = undefined;
        if (!wanted) {
          return;
        }
        host.onState(false);
        const [type = "audio/webm"] = (current.mimeType || "audio/webm").split(
          ";"
        );
        const extension = type.split("/")[1] ?? "webm";
        const file = new File(parts, `audio.${extension}`, { type });
        host.onDone(file, Math.round((Date.now() - began) / 1000));
      });
      recorder = current;
      current.start();
      host.onState(true);
      scope.timeout(() => {
        if (recorder === current) {
          stop();
        }
      }, longest);
    } catch {
      release(media);
      recorder = undefined;
      host.onState(false);
    } finally {
      starting = false;
    }
  };
  return {
    toggle() {
      if (recorder) {
        stop();
      } else if (!starting) {
        start();
      }
    },
  };
};
