import { quietly } from "@ownside/core/async";

/** Samples in a second, as the voice service sends and expects them. */
const sampleRate = 24_000;
const chunkSamples = 4096;
/** Runs in the audio thread and passes the microphone's samples on. */
const tapCode = `registerProcessor("ownside-tap",class extends AudioWorkletProcessor{process([input]){if(input[0]){this.port.postMessage(input[0].slice())}return true}})`;

export const voiceSupported = () =>
  "AudioContext" in window &&
  "AudioWorkletNode" in window &&
  navigator.mediaDevices?.getUserMedia !== undefined;

const toBase64 = (samples: Float32Array) => {
  const view = new DataView(new ArrayBuffer(samples.length * 2));
  for (const [index, sample] of samples.entries()) {
    const level = Math.max(-1, Math.min(1, sample));
    view.setInt16(index * 2, level * (level < 0 ? 0x80_00 : 0x7f_ff), true);
  }
  let text = "";
  for (const byte of new Uint8Array(view.buffer)) {
    text += String.fromCodePoint(byte);
  }
  return btoa(text);
};
const fromBase64 = (payload: string) => {
  const bytes = Uint8Array.from(
    atob(payload),
    (letter) => letter.codePointAt(0) ?? 0
  );
  const view = new DataView(bytes.buffer);
  return Float32Array.from(
    { length: Math.floor(bytes.length / 2) },
    (_item, index) => view.getInt16(index * 2, true) / 0x80_00
  );
};

const listen = (deviceId?: string) =>
  navigator.mediaDevices.getUserMedia({
    audio: {
      autoGainControl: false,
      echoCancellation: true,
      noiseSuppression: false,
      ...(deviceId && { deviceId: { exact: deviceId } }),
    },
  });
const release = (stream: MediaStream) => {
  for (const track of stream.getTracks()) {
    track.stop();
  }
};

/** Microphone and speaker of one call. It rejects without a microphone. */
export const openAudio = async (signal: AbortSignal) => {
  const context = new AudioContext({ sampleRate });
  const code = URL.createObjectURL(
    new Blob([tapCode], { type: "text/javascript" })
  );
  let stream: MediaStream;
  try {
    await context.audioWorklet.addModule(code);
    signal.throwIfAborted();
    stream = await listen();
  } catch (error) {
    await quietly(context.close());
    throw error;
  } finally {
    URL.revokeObjectURL(code);
  }
  const tap = new AudioWorkletNode(context, "ownside-tap");
  let input = context.createMediaStreamSource(stream);
  let closed = false;
  let muted = false;
  let waiting: number[] = [];
  let next = 0;
  const playing = new Set<AudioBufferSourceNode>();
  input.connect(tap);
  // A node only runs while it leads to the speaker. The tap itself is silent.
  tap.connect(context.destination);

  return {
    async close() {
      closed = true;
      release(stream);
      await quietly(context.close());
    },
    /** Play a chunk after the ones before it. */
    play(payload: string, onEnd?: () => void) {
      const samples = fromBase64(payload);
      if (!samples.length) {
        onEnd?.();
        return;
      }
      const buffer = context.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      node.addEventListener("ended", () => {
        if (playing.delete(node)) {
          onEnd?.();
        }
      });
      playing.add(node);
      next = Math.max(next, context.currentTime);
      node.start(next);
      next += buffer.duration;
    },
    /** Pass the microphone on in chunks. */
    record(send: (payload: string) => void) {
      tap.port.addEventListener(
        "message",
        ({ data }: MessageEvent<Float32Array>) => {
          waiting.push(...(muted ? data.map(() => 0) : data));
          while (waiting.length >= chunkSamples) {
            send(toBase64(Float32Array.from(waiting.slice(0, chunkSamples))));
            waiting = waiting.slice(chunkSamples);
          }
        }
      );
      tap.port.start();
    },
    setMuted(value: boolean) {
      muted = value;
    },
    /** Stop at once, because the visitor speaks. */
    silence() {
      const nodes = [...playing];
      playing.clear();
      next = 0;
      for (const node of nodes) {
        node.stop();
      }
    },
    async switchTo(deviceId: string) {
      const replacement = await listen(deviceId);
      if (closed) {
        release(replacement);
        return;
      }
      input.disconnect();
      release(stream);
      stream = replacement;
      input = context.createMediaStreamSource(stream);
      input.connect(tap);
    },
  };
};

export type CallAudio = Awaited<ReturnType<typeof openAudio>>;

/** Microphones that the visitor can choose, once the browser names them. */
export const microphones = async () => {
  const devices = await quietly(navigator.mediaDevices.enumerateDevices());
  return (devices ?? []).filter(
    ({ kind, label }) => kind === "audioinput" && label
  );
};
