import { quietly } from "@ownside/core/async";

import { voiceRate } from "./voice-capture.js";
import type { VoiceCodec, VoiceFrame } from "./voice-frames.js";

const delays = { first: 0.06, longest: 0.24, step: 0.06 };
const quiet = 0.2;

interface Piece {
  chunk: number;
  end: number;
  node: AudioBufferSourceNode;
  start: number;
  turn: number;
}
interface Place {
  chunk: number;
  /** Not part of the reply itself. */
  filler: boolean;
  last: boolean;
  turn: number;
}

/**
 * Lead the sound through a connection of the page with itself, because some browsers only
 * cancel the echo of sound that arrives over a connection.
 */
const openLoop = async (output: MediaStream) => {
  const near = new RTCPeerConnection();
  const far = new RTCPeerConnection();
  const close = () => {
    near.close();
    far.close();
  };
  try {
    near.addEventListener("icecandidate", ({ candidate }) =>
      quietly(far.addIceCandidate(candidate ?? undefined))
    );
    far.addEventListener("icecandidate", ({ candidate }) =>
      quietly(near.addIceCandidate(candidate ?? undefined))
    );
    const { promise, reject, resolve } = Promise.withResolvers<MediaStream>();
    const timer = setTimeout(() => reject(new Error("No connection")), 2000);
    far.addEventListener("track", ({ streams, track }) =>
      resolve(streams[0] ?? new MediaStream([track]))
    );
    for (const track of output.getTracks()) {
      near.addTrack(track, output);
    }
    await near.setLocalDescription();
    await far.setRemoteDescription(near.localDescription ?? { type: "offer" });
    await far.setLocalDescription();
    await near.setRemoteDescription(far.localDescription ?? { type: "answer" });
    const stream = await promise;
    clearTimeout(timer);
    return { close, stream };
  } catch {
    close();
  }
};

export interface PlaybackOptions {
  codec: VoiceCodec;
  /** The browser needs a click before it plays sound. */
  onBlocked: (blocked: boolean) => void;
  /** Everything of a turn was heard, or nothing of it is left. */
  onEnd: (turn: number) => void;
  onProblem: () => void;
  onStart: (turn: number) => void;
}

/** Play the agent without gaps. */
export const openPlayback = async (
  context: AudioContext,
  { codec, onBlocked, onEnd, onProblem, onStart }: PlaybackOptions
) => {
  const volume = context.createGain();
  const output = context.createMediaStreamDestination();
  volume.connect(output);
  const loop =
    "RTCPeerConnection" in window ? await openLoop(output.stream) : undefined;
  const speaker = new Audio();
  if (loop) {
    speaker.srcObject = loop.stream;
  } else {
    volume.disconnect();
    volume.connect(context.destination);
  }

  let closed = false;
  let delay = delays.first;
  let next = 0;
  let heard = 0;
  let playing: number | undefined;
  const places: Place[] = [];
  const pieces = new Set<Piece>();
  const dropped = new Set<number>();
  const complete = new Set<number>();
  /** Seconds of the reply that got a place, by turn. */
  const planned = new Map<number, number>();
  /** The last chunk that is no longer wanted, by turn. */
  const retired = new Map<number, number>();

  const isLeft = (turn: number) =>
    places.some((place) => place.turn === turn) ||
    [...pieces].some((piece) => piece.turn === turn);
  const settle = (turn: number) => {
    if (!isLeft(turn) && (complete.has(turn) || dropped.has(turn))) {
      complete.delete(turn);
      if (playing === turn) {
        playing = undefined;
      }
      onEnd(turn);
    }
  };
  const isWanted = ({ chunk, turn }: Place) =>
    !closed && !dropped.has(turn) && chunk > (retired.get(turn) ?? 0);

  const schedule = (buffer: AudioBuffer, place: Place) => {
    if (!isWanted(place)) {
      settle(place.turn);
      return;
    }
    const { chunk, filler, last, turn } = place;
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(volume);
    if (next < context.currentTime) {
      // The sound ran out in the middle of a turn, so the next pause is a bit longer.
      if (playing === turn && next > 0) {
        delay = Math.min(delays.longest, delay + delays.step);
      }
      next = context.currentTime + delay;
    }
    const end = next + buffer.duration;
    const piece = { chunk, end, node, start: next, turn };
    pieces.add(piece);
    node.addEventListener("ended", () => {
      if (pieces.delete(piece)) {
        if (last) {
          heard = Math.max(heard, chunk);
        }
        settle(turn);
      }
    });
    node.start(next);
    next = end;
    if (!filler) {
      planned.set(turn, (planned.get(turn) ?? 0) + buffer.duration);
    }
    if (playing !== turn) {
      playing = turn;
      onStart(turn);
    }
  };
  const bufferOf = (samples: Float32Array<ArrayBuffer>, rate: number) => {
    const buffer = context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  };
  const decoder =
    codec === "opus"
      ? new AudioDecoder({
          error: () => !closed && onProblem(),
          output(data) {
            const samples = new Float32Array(data.numberOfFrames);
            data.copyTo(samples, { format: "f32-planar", planeIndex: 0 });
            const rate = data.sampleRate;
            data.close();
            const place = places.shift();
            if (place) {
              schedule(bufferOf(samples, rate), place);
            }
          },
        })
      : undefined;
  decoder?.configure({
    codec: "opus",
    numberOfChannels: 1,
    sampleRate: voiceRate,
  });

  const silence = (matches: (piece: Piece) => boolean) => {
    for (const piece of pieces) {
      if (matches(piece)) {
        pieces.delete(piece);
        piece.node.stop();
        piece.node.disconnect();
      }
    }
    if (pieces.size === 0) {
      next = 0;
    }
  };
  let count = 0;
  const isPlaying = async () => {
    await context.resume();
    if (loop) {
      await speaker.play();
    }
    return context.state === "running";
  };
  const resume = async () => {
    // Browsers keep the promise open until a click, so the wait has an end.
    const wait = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => wait.resolve(false), 1000);
    const works = await Promise.race([
      isPlaying().catch(() => false),
      wait.promise,
    ]);
    clearTimeout(timer);
    if (!closed) {
      onBlocked(!works);
    }
  };

  return {
    close() {
      closed = true;
      silence(() => true);
      speaker.srcObject = null;
      loop?.close();
      if (decoder && decoder.state !== "closed") {
        decoder.close();
      }
    },
    /** Make the agent quieter while it is unclear whether the visitor interrupts. */
    duck(isQuiet: boolean) {
      volume.gain.setTargetAtTime(
        isQuiet ? quiet : 1,
        context.currentTime,
        0.03
      );
    },
    /** The service sent everything of a turn. */
    endTurn(turn: number) {
      complete.add(turn);
      settle(turn);
    },
    get heard() {
      return heard;
    },
    interrupt(turn: number) {
      dropped.add(turn);
      silence((piece) => piece.turn === turn);
      settle(turn);
    },
    play({ packets, timestamp, turn }: VoiceFrame, filler = false) {
      for (const [index, packet] of packets.entries()) {
        const place = {
          chunk: timestamp,
          filler,
          last: index === packets.length - 1,
          turn,
        };
        if (decoder) {
          places.push(place);
          count += 1;
          decoder.decode(
            new EncodedAudioChunk({
              data: packet,
              timestamp: count * 20_000,
              type: "key",
            })
          );
        } else {
          const view = new DataView(packet.buffer, packet.byteOffset);
          const samples = Float32Array.from(
            { length: packet.length / 2 },
            (_item, at) => view.getInt16(at * 2, true) / 0x80_00
          );
          schedule(bufferOf(samples, voiceRate), place);
        }
      }
    },
    /** How much of a reply was heard, and how much is known so far, in milliseconds. */
    progress(turn: number) {
      const all = planned.get(turn) ?? 0;
      let left = 0;
      for (const piece of pieces) {
        if (piece.turn === turn) {
          left += piece.end - Math.max(piece.start, context.currentTime);
        }
      }
      return {
        all: all * 1000,
        final: complete.has(turn),
        heard: Math.max(0, all - left) * 1000,
      };
    },
    resume,
    /** The agent takes back a part of what it was going to say. */
    retire(turn: number, through: number) {
      retired.set(turn, through);
      planned.delete(turn);
      silence((piece) => piece.turn === turn && piece.chunk <= through);
    },
    get turn() {
      return playing;
    },
  };
};
export type VoicePlayback = Awaited<ReturnType<typeof openPlayback>>;
