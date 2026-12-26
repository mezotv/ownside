import { quietly } from "@ownside/core/async";

import { pcmPacketSize } from "./voice-frames.js";
import type { VoiceCodec } from "./voice-frames.js";

export const voiceRate = 16_000;
const packetSamples = pcmPacketSize / 2;
const recorderName = "ownside-ada-voice";
/** Runs in the audio thread. It averages the samples down to the rate of the service. */
const recorder = `registerProcessor("${recorderName}",class extends AudioWorkletProcessor{
constructor(){super();this.step=sampleRate/${voiceRate};this.left=this.step;this.sum=0;this.packet=new Float32Array(${packetSamples});this.size=0}
process([input]){const samples=input[0];if(!samples){return true}
for(const sample of samples){let rest=1;while(rest>=this.left){this.sum+=sample*this.left;rest-=this.left;this.packet[this.size++]=this.sum/this.step;this.sum=0;this.left=this.step;
if(this.size===${packetSamples}){this.port.postMessage(this.packet.slice());this.size=0}}this.sum+=sample*rest;this.left-=rest}
return true}})`;

const gate = { floor: 0.012, hang: 10, onset: 6, ratio: 3 };
const silentPackets = 100;
export const speechTimeout = 10_000;
/** Tell the encoder that it gets speech. */
const tuning = {
  application: "voip",
  frameDuration: 20_000,
  signal: "voice",
  usedtx: true,
};
const opus = {
  bitrate: 20_000,
  codec: "opus",
  numberOfChannels: 1,
  sampleRate: voiceRate,
};

export const voiceSupported = () =>
  "AudioContext" in window &&
  "AudioWorkletNode" in window &&
  navigator.mediaDevices?.getUserMedia !== undefined;

/** Browsers without an encoder for Opus send plain samples. */
export const chooseCodec = async (): Promise<VoiceCodec> => {
  if (!("AudioEncoder" in window && "AudioDecoder" in window)) {
    return "pcm16";
  }
  const [encoder, decoder] = await Promise.all([
    quietly(AudioEncoder.isConfigSupported(opus)),
    quietly(AudioDecoder.isConfigSupported(opus)),
  ]);
  return encoder?.supported && decoder?.supported ? "opus" : "pcm16";
};

const toPcm = (samples: Float32Array) => {
  const view = new DataView(new ArrayBuffer(samples.length * 2));
  for (const [index, sample] of samples.entries()) {
    const level = Math.max(-1, Math.min(1, sample));
    view.setInt16(index * 2, level * (level < 0 ? 0x80_00 : 0x7f_ff), true);
  }
  return new Uint8Array(view.buffer);
};

/** Decide when the visitor speaks, against the noise of the room. */
export const createSpeechGate = () => {
  let noise = 0;
  let loud = 0;
  let hang = 0;
  let speaking = false;
  return {
    /** Whether a packet of this loudness belongs to speech or follows it closely. */
    hear(level: number) {
      const limit = Math.max(gate.floor, noise * gate.ratio);
      if (level > limit) {
        loud += 1;
        if (loud >= gate.onset || speaking) {
          speaking = true;
          ({ hang } = gate);
        }
      } else {
        loud = 0;
        noise = noise * 0.95 + level * 0.05;
        hang = Math.max(0, hang - 1);
        speaking = hang > 0;
      }
      return { sends: level > gate.floor || hang > 0, speaking };
    },
  };
};

export interface CaptureOptions {
  codec: VoiceCodec;
  /** Whether the call still goes on. The visitor can end it before allowing the microphone. */
  isActive: () => boolean;
  /** Loudness in steps from zero to one. */
  onLevel: (level: number) => void;
  onPacket: (packet: Uint8Array) => void;
  onProblem: () => void;
  onSpeech: (speaking: boolean) => void;
}

const release = (stream: MediaStream) => {
  for (const track of stream.getTracks()) {
    track.stop();
  }
};
const releaseLate = async (request: Promise<MediaStream>) => {
  release(await request);
};

const microphone = async () => {
  const request = navigator.mediaDevices.getUserMedia({
    audio: {
      autoGainControl: true,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
    },
  });
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(
    () =>
      reject(new DOMException("The microphone did not start.", "TimeoutError")),
    speechTimeout
  );
  try {
    return await Promise.race([request, promise]);
  } catch (error) {
    // The visitor can still allow the microphone later, when nobody waits for it.
    quietly(releaseLate(request));
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

const record = (
  context: AudioContext,
  first: MediaStream,
  { codec, onLevel, onPacket, onProblem, onSpeech }: CaptureOptions
) => {
  let stream = first;
  let source = context.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(context, recorderName);
  // A node only runs while it leads to the speaker. This one stays silent.
  tap.connect(context.destination);
  source.connect(tap);

  let closed = false;
  let muted = false;
  let speaking = false;
  let silent = 0;
  let level = 0;
  let levelAt = 0;
  let count = 0;
  let speech = createSpeechGate();
  const encoder =
    codec === "opus"
      ? new AudioEncoder({
          error: () => !closed && onProblem(),
          output(chunk) {
            const packet = new Uint8Array(chunk.byteLength);
            chunk.copyTo(packet);
            if (!closed && !muted) {
              onPacket(packet);
            }
          },
        })
      : undefined;
  encoder?.configure({
    ...opus,
    bitrateMode: "variable",
    opus: tuning,
  });

  const encode = (samples: Float32Array<ArrayBuffer>) => {
    if (!encoder) {
      onPacket(toPcm(samples));
      return;
    }
    const data = new AudioData({
      data: samples,
      format: "f32",
      numberOfChannels: 1,
      numberOfFrames: samples.length,
      sampleRate: voiceRate,
      timestamp: count * 20_000,
    });
    encoder.encode(data);
    data.close();
  };
  const show = (loudness: number) => {
    const next = Math.round(Math.min(1, loudness * 5) * 20) / 20;
    if (next !== level && performance.now() - levelAt >= 100) {
      level = next;
      levelAt = performance.now();
      onLevel(next);
    }
  };
  const report = (next: boolean) => {
    if (next !== speaking) {
      speaking = next;
      onSpeech(next);
    }
  };
  tap.port.addEventListener(
    "message",
    ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => {
      if (closed) {
        return;
      }
      count += 1;
      const sum = data.reduce((total, sample) => total + sample * sample, 0);
      const loudness = Math.sqrt(sum / data.length);
      // A microphone that works always has some noise.
      silent = loudness === 0 ? silent + 1 : 0;
      if (silent === silentPackets && !muted) {
        onProblem();
      }
      if (muted) {
        show(0);
        return;
      }
      show(loudness);
      const heard = speech.hear(loudness);
      report(heard.speaking);
      if (heard.sends) {
        encode(data);
      }
    }
  );
  tap.port.start();

  const watch = (current: MediaStream) => {
    const [track] = current.getTracks();
    const stopped = () => {
      if (!closed && current === stream) {
        onProblem();
      }
    };
    for (const name of ["ended", "mute"]) {
      track?.addEventListener(name, stopped);
    }
  };
  watch(stream);
  return {
    close() {
      closed = true;
      release(stream);
      source.disconnect();
      tap.disconnect();
      tap.port.close();
      if (encoder && encoder.state !== "closed") {
        encoder.close();
      }
    },
    /** Ask for the microphone again after it stopped. */
    async restart() {
      const next = await microphone();
      if (closed) {
        release(next);
        return;
      }
      source.disconnect();
      release(stream);
      stream = next;
      silent = 0;
      speech = createSpeechGate();
      source = context.createMediaStreamSource(stream);
      source.connect(tap);
      watch(stream);
    },
    setMuted(value: boolean) {
      muted = value;
      silent = 0;
      for (const track of stream.getTracks()) {
        track.enabled = !value;
      }
      if (value) {
        report(false);
      }
    },
  };
};
export type VoiceCapture = ReturnType<typeof record>;

const checkActive = ({ isActive }: CaptureOptions) => {
  if (!isActive()) {
    throw new DOMException("The call has ended.", "AbortError");
  }
};

/** Record the visitor. It rejects without a microphone, and after the end of the call. */
export const openCapture = async (
  context: AudioContext,
  options: CaptureOptions
) => {
  const code = URL.createObjectURL(
    new Blob([recorder], { type: "text/javascript" })
  );
  try {
    await context.audioWorklet.addModule(code);
  } finally {
    URL.revokeObjectURL(code);
  }
  checkActive(options);
  const stream = await microphone();
  try {
    checkActive(options);
    return record(context, stream, options);
  } catch (error) {
    release(stream);
    throw error;
  }
};
