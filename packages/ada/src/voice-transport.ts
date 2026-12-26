import { fieldsOf, numberOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { decodeFrame, encodeFrame, frameLimits } from "./voice-frames.js";
import type { VoiceCodec, VoiceFrame } from "./voice-frames.js";

export interface VoicePass {
  expiresAt: number;
  id: string;
  token: string;
  url: string;
}
export interface VoiceTransportOptions {
  codec: VoiceCodec;
  /** The number of the last chunk that was heard. */
  heard: () => number;
  /** A message of the service other than the ones that keep the connection going. */
  onAction: (action: string, data: Fields) => void;
  onAudio: (frame: VoiceFrame) => void;
  onLost: () => void;
  onReady: () => void;
  /** The connection is over for good. */
  onStop: (code: number) => void;
  pass: VoicePass;
  /** Ask for a new token of the same call. */
  renew: () => Promise<Pick<VoicePass, "expiresAt" | "token"> | undefined>;
}

const timing = {
  ack: 5000,
  grace: 15_000,
  keep: 2000,
  ping: 15_000,
  pong: 10_000,
  pump: 11,
  ready: 5000,
  silence: 1000,
  tail: 1500,
  tailStep: 40,
  token: 60_000,
};
const delays = { first: 250, longest: 2000 };
const most = { buffered: 65_536, kept: 100 };
export const closeCodes = {
  end: 4100,
  invalid: 4103,
  noReplay: 4108,
  restart: 4106,
  retry: 4000,
  token: 4001,
};
const temporary = new Set([
  1000, 1006, 1013, 4000, 4001, 4008, 4029, 4101, 4107,
]);

/** Carry the sound of a call. Short interruptions are bridged without losing speech. */
export const createVoiceTransport = (options: VoiceTransportOptions) => {
  const { codec, heard, onAction, onAudio, onLost, onReady, onStop, renew } =
    options;
  const scope = createScope();
  let { pass } = options;
  let link = createScope();
  let socket: WebSocket | undefined;
  let attached = false;
  let everAttached = false;
  let extendable = { idle: false, limit: false };
  let attempt = 0;
  let lostAt: number | undefined;
  let openedAt: number | undefined;
  let sequence = 0;
  let lastTime = 0;
  let received = 0;
  let retired = 0;
  let waitsForToken = false;
  let lastSent = 0;
  let speechEnd = 0;
  let waiting: Uint8Array[] = [];
  let kept: { at: number; frame: VoiceFrame }[] = [];
  let replaying: VoiceFrame[] = [];
  const turns = new Set<number>();
  const interrupted = new Set<number>();
  const interrupts = new Map<number, Fields>();

  const write = (message: Fields) => {
    if (attached && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  };
  const stop = (code: number) => {
    if (scope.active) {
      scope.dispose();
      link.dispose();
      onStop(code);
    }
  };
  const drop = (code: number) => {
    const old = socket;
    socket = undefined;
    attached = false;
    link.dispose();
    old?.close(code);
  };

  const lost = (code: number) => {
    if (!scope.active) {
      return;
    }
    drop(code >= closeCodes.retry ? code : closeCodes.retry);
    if (!temporary.has(code)) {
      stop(code);
      return;
    }
    if (lostAt === undefined) {
      lostAt = Date.now();
      if (everAttached) {
        onLost();
      }
    }
    if (Date.now() - lostAt >= timing.grace) {
      stop(code);
      return;
    }
    const delay = Math.min(delays.longest, delays.first * 2 ** attempt);
    attempt += 1;
    link = createScope();
    link.timeout(
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      () => connect(code === closeCodes.token),
      delay * (0.75 + Math.random() * 0.5)
    );
  };

  const refresh = async () => {
    const next = await renew();
    if (!next || !scope.active) {
      return false;
    }
    pass = { ...pass, ...next };
    return true;
  };
  const renewInPlace = async () => {
    const isRenewed = await refresh();
    if (!isRenewed || !attached) {
      lost(closeCodes.token);
      return;
    }
    waitsForToken = true;
    write({ action: "token_refresh", token: pass.token });
    link.timeout(() => {
      if (waitsForToken) {
        lost(closeCodes.token);
      }
    }, timing.ack);
  };
  const planRenewal = () => {
    link.timeout(
      () => renewInPlace(),
      Math.max(0, pass.expiresAt - Date.now() - timing.token)
    );
  };

  const sendFrame = (frame: VoiceFrame) => {
    socket?.send(encodeFrame(codec, frame));
    lastSent = Date.now();
  };
  const nextTime = () => {
    openedAt ??= performance.now();
    lastTime = Math.max(lastTime + 1, Math.round(performance.now() - openedAt));
    return lastTime;
  };
  const prune = () => {
    const from = Date.now() - timing.keep;
    kept = kept.filter(({ at }) => at >= from).slice(-most.kept);
  };
  /** Pass on what waits, in the order it was spoken. */
  const pump = () => {
    if (!attached || !socket) {
      return;
    }
    if (socket.bufferedAmount > most.buffered) {
      lost(closeCodes.retry);
      return;
    }
    const again = replaying.shift();
    if (again) {
      sendFrame({ ...again, replay: true });
      return;
    }
    if (waiting.length > 0) {
      const packets = waiting.splice(0, frameLimits.packets);
      sequence += 1;
      const frame: VoiceFrame = {
        kind: "up",
        packets,
        replay: false,
        sequence,
        timestamp: nextTime(),
        turn: 0,
      };
      kept.push({ at: Date.now(), frame });
      prune();
      sendFrame(frame);
      return;
    }
    const isTail = Date.now() - speechEnd < timing.tail;
    const pause = isTail ? timing.tailStep : timing.silence;
    if (Date.now() - lastSent >= pause) {
      sendFrame({
        kind: "silence",
        packets: [],
        replay: false,
        sequence: 0,
        timestamp: nextTime(),
        turn: 0,
      });
    }
  };

  const acknowledge = (through: number | undefined) => {
    if (through !== undefined) {
      kept = kept.filter(({ frame }) => frame.sequence > through);
    }
  };
  const ready = (data: Fields) => {
    const isSame = textOf(data.session_id) === pass.id;
    if (attached || !isSame || (everAttached && data.resumed !== true)) {
      lost(closeCodes.invalid);
      return;
    }
    acknowledge(numberOf(data.up_ack_seq));
    prune();
    replaying = everAttached ? kept.map(({ frame }) => frame) : [];
    attached = true;
    everAttached = true;
    extendable = {
      idle: data.idle_extend === true,
      limit: data.max_duration_extend === true,
    };
    attempt = 0;
    lostAt = undefined;
    lastSent = Date.now();
    received = heard();
    turns.clear();
    for (const message of interrupts.values()) {
      write(message);
    }
    planRenewal();
    link.interval(pump, timing.pump);
    onReady();
  };
  let answered = true;
  const ping = () => {
    answered = false;
    write({ action: "ping" });
    link.timeout(() => {
      if (!answered) {
        lost(closeCodes.retry);
      }
    }, timing.pong);
  };

  const control = (data: Fields) => {
    const action = textOf(data.action);
    const turn = numberOf(data.turn_id) ?? 0;
    if (action === "ready") {
      ready(data);
      return;
    }
    if (action === undefined || (!attached && action !== "error")) {
      lost(closeCodes.invalid);
      return;
    }
    switch (action) {
      case "pong": {
        answered = true;
        return;
      }
      case "speech_reset": {
        retired = Math.max(retired, numberOf(data.through_chunk_id) ?? 0);
        break;
      }
      case "token_refresh_ack": {
        waitsForToken = false;
        planRenewal();
        return;
      }
      case "turn_end": {
        if (data.interrupted === true) {
          interrupts.delete(turn);
          interrupted.add(turn);
        }
        break;
      }
      case "turn_start": {
        turns.add(turn);
        break;
      }
      case "up_ack": {
        acknowledge(numberOf(data.seq));
        return;
      }
      default: {
        break;
      }
    }
    onAction(action, data);
  };
  const sound = (buffer: ArrayBuffer) => {
    const frame = decodeFrame(codec, buffer);
    if (!attached || !frame || !turns.has(frame.turn)) {
      lost(closeCodes.invalid);
      return;
    }
    const { replay, timestamp, turn } = frame;
    if (timestamp <= received) {
      return;
    }
    const isNext = timestamp === Math.max(received, retired) + 1;
    if (!isNext && !replay && interrupted.size === 0) {
      lost(closeCodes.invalid);
      return;
    }
    received = timestamp;
    if (!interrupted.has(turn)) {
      onAudio(frame);
    }
  };

  const open = () => {
    const current = new WebSocket(
      `${pass.url}?token=${encodeURIComponent(pass.token)}`
    );
    current.binaryType = "arraybuffer";
    socket = current;
    const isCurrent = () => socket === current && scope.active;
    current.addEventListener("open", () => {
      if (!isCurrent()) {
        return;
      }
      const resume = everAttached
        ? {
            resume: {
              last_acked_up_seq: (kept[0]?.frame.sequence ?? sequence + 1) - 1,
              last_played_chunk_id: heard(),
            },
          }
        : {};
      current.send(
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        JSON.stringify({
          action: "hello",
          codec,
          sample_rate: 16_000,
          frame_ms: 20,
          idle_warning: true,
          max_duration_warning: true,
          hold_chunks: true,
          ...resume,
        })
      );
    });
    current.addEventListener("message", ({ data }: MessageEvent) => {
      if (!isCurrent()) {
        return;
      }
      if (data instanceof ArrayBuffer) {
        sound(data);
      } else {
        control(fieldsOf(parseFields(String(data))));
      }
    });
    current.addEventListener("close", ({ code }) => {
      if (isCurrent()) {
        lost(code);
      }
    });
    link.timeout(() => {
      if (!attached) {
        lost(closeCodes.retry);
      }
    }, timing.ready);
    link.interval(ping, timing.ping);
  };
  const connect = async (needsToken = false) => {
    link.dispose();
    link = createScope();
    const isShort = pass.expiresAt - Date.now() < timing.token;
    if ((needsToken || isShort) && everAttached && !(await refresh())) {
      lost(closeCodes.retry);
      return;
    }
    if (scope.active) {
      open();
    }
  };
  /** The network changed, so the old connection is of no use. */
  const hurry = () => {
    if (scope.active && everAttached && !attached) {
      attempt = 0;
      drop(closeCodes.retry);
      connect();
    }
  };
  scope.listen(window, "offline", () => attached && lost(closeCodes.retry));
  scope.listen(window, "online", hurry);
  const seen = () => document.visibilityState === "visible" && hurry();
  document.addEventListener("visibilitychange", seen);
  scope.add(() => document.removeEventListener("visibilitychange", seen));

  return {
    connect: () => connect(),
    /** Close the connection. The service hears when the visitor ended the call. */
    end(byVisitor: boolean) {
      if (byVisitor) {
        write({ action: "end", reason: "client_end" });
      }
      scope.dispose();
      drop(closeCodes.end);
    },
    extend(kind: "idle" | "limit") {
      if (extendable[kind]) {
        write({
          action: kind === "idle" ? "idle_extend" : "max_duration_extend",
        });
      }
    },
    interrupt(turn: number, outcome: string) {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      const message = {
        action: "interrupt",
        turn_id: turn,
        outcome,
      };
      interrupts.set(turn, message);
      write(message);
    },
    send(packet: Uint8Array) {
      waiting = [...waiting, packet].slice(-most.kept);
      speechEnd = Date.now();
    },
  };
};
export type VoiceTransport = ReturnType<typeof createVoiceTransport>;
