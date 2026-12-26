import { pause, quietly } from "@ownside/core/async";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { isPhone } from "./device.js";
import type { Context } from "./state.js";
import { createBarge } from "./voice-barge.js";
import { chooseCodec, openCapture } from "./voice-capture.js";
import type { VoiceCapture } from "./voice-capture.js";
import type { VoiceFrame } from "./voice-frames.js";
import { openPlayback } from "./voice-playback.js";
import type { VoicePlayback } from "./voice-playback.js";
import {
  captureProblem,
  endOf,
  problems,
  refusalOf,
  refusalProblem,
} from "./voice-rules.js";
import type { VoiceEnd, VoiceProblem, VoiceState } from "./voice-state.js";
import { createTranscriber } from "./voice-transcript.js";
import { closeCodes, createVoiceTransport } from "./voice-transport.js";
import type { VoicePass, VoiceTransport } from "./voice-transport.js";
import type { Answer } from "./wire.js";

const waits = {
  clock: 1000,
  handoff: 20_000,
  renewal: 1000,
  request: 10_000,
  rest: 3000,
};
/** How long a character takes as long as the service does not tell. */
const characterTime = 65;
const mostRestarts = 3;
const passing = new Set([0, 429, 503]);

const readToken = (answer: Answer) => {
  const body = fieldsOf(answer.body);
  const token = textOf(body.voice_token);
  const id = textOf(body.voice_session_id);
  const seconds = numberOf(body.expires_at);
  if (answer.ok && token && id && seconds) {
    return { expiresAt: seconds * 1000, id, token };
  }
};
const readPass = (answer: Answer): VoicePass | undefined => {
  const token = readToken(answer);
  const url = textOf(fieldsOf(answer.body).ws_url) ?? "";
  if (!token || !URL.canParse(url)) {
    return;
  }
  const { hash, protocol, search, username } = new URL(url);
  const isPlain = protocol === "wss:" && !hash && !search && !username;
  return isPlain ? { ...token, url } : undefined;
};

/** Computers of Apple and tablets give the same name, but only tablets have a touch screen. */
const isHandheld = () =>
  isPhone() ||
  (navigator.maxTouchPoints > 1 && navigator.userAgent.includes("Macintosh"));

export interface CallHooks {
  onEnd: (reason: VoiceEnd) => void;
  onFail: (problem: VoiceProblem, answer?: Answer) => void;
  onLevel: (level: number) => void;
  onReady: () => void;
}

const browserAudio = { chooseCodec, openCapture, openPlayback };

/** One call, from the microphone to the end of the connection. */
export const createCall = (
  context: Pick<
    Context,
    "changed" | "session" | "state" | "transcript" | "wire"
  >,
  voice: VoiceState,
  hooks: CallHooks,
  devices = browserAudio
) => {
  const { changed, session, state, wire } = context;
  const scope = createScope();
  const audio = new AudioContext();
  const turns = new Set<number>();
  const holds = new Map<number, readonly [number, number]>();
  /** When the characters of a reply are heard. */
  const starts = new Map<number, number[]>();
  let capture: VoiceCapture | undefined;
  let playback: VoicePlayback | undefined;
  let transport: VoiceTransport | undefined;
  let id: string | undefined;
  let isSpeaking = false;
  let isLost = false;
  let restarts = 0;
  let isRestarting = false;
  let leaving: VoiceEnd | undefined;
  /** The service has nothing more to say. */
  let isClosing = false;
  let stopWaiting: (() => void) | undefined;

  const remove = (call: string) => {
    const token = session.current?.messagingToken;
    const headers = new Headers({ "Content-Type": "application/json" });
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    quietly(
      fetch(`${wire.base}voice/sessions/${encodeURIComponent(call)}`, {
        credentials: "omit",
        headers,
        keepalive: true,
        method: "DELETE",
      })
    );
  };
  /** Say goodbye to the service, unless the page may not send anything any more. */
  const close = (byVisitor: boolean) => {
    const isReleased = wire.signal.aborted;
    scope.dispose();
    capture?.close();
    playback?.close();
    transport?.end(byVisitor && !isReleased);
    quietly(audio.close());
    if (id && !isReleased) {
      remove(id);
    }
  };
  const finish = (reason: VoiceEnd) => {
    if (scope.active) {
      close(reason === "client");
      hooks.onEnd(reason);
    }
  };
  const fail = (problem: VoiceProblem, answer?: Answer) => {
    if (scope.active) {
      close(false);
      hooks.onFail(problem, answer);
    }
  };

  const show = () => {
    if (isLost) {
      voice.phase = "reconnecting";
    } else {
      const isHeard = playback?.turn !== undefined && !isSpeaking;
      voice.phase = isHeard ? "speaking" : "listening";
    }
    changed();
  };
  const barge = createBarge(scope, {
    duck: (quiet) => playback?.duck(quiet),
    isPlaying: () => playback?.turn !== undefined,
  });
  const transcriber = createTranscriber(voice, {
    messages: () => context.transcript.all.map(({ key }) => key),
    understand: (understood) => barge.understand(understood),
  });

  const rest = () => {
    if (leaving && isClosing && turns.size === 0) {
      finish(leaving);
    }
  };
  const endTurn = (turn: number) => {
    turns.delete(turn);
    holds.delete(turn);
    starts.delete(turn);
    if (voice.holding === turn) {
      voice.holding = undefined;
    }
    show();
    rest();
  };
  const interrupt = (turn: number) => {
    barge.release();
    playback?.interrupt(turn);
    endTurn(turn);
  };
  /**
   * Say goodbye before the call ends. The chat can know first that a person takes over.
   * The service then still has time for its last words.
   */
  const leave = (reason: VoiceEnd, isLast = false) => {
    if (!transport || (isLast && turns.size === 0)) {
      finish(reason);
      return;
    }
    if (leaving && !isLast) {
      return;
    }
    if (!leaving) {
      capture?.close();
      barge.release();
      isSpeaking = false;
      voice.warnings = [];
      hooks.onLevel(0);
    }
    leaving = reason;
    isClosing = isLast;
    stopWaiting?.();
    stopWaiting = scope.timeout(
      () => finish(reason),
      isLast ? waits.rest : waits.handoff
    );
    show();
  };

  const play = (frame: VoiceFrame) => {
    const { timestamp, turn } = frame;
    const hold = holds.get(turn);
    const isReply = !hold || timestamp > hold[1];
    if (isReply) {
      voice.awaiting = false;
      if (voice.holding === turn) {
        voice.holding = undefined;
      }
    }
    playback?.play(frame, !isReply);
  };
  const startTurn = (turn: number, data: Fields) => {
    turns.add(turn);
    const range = Array.isArray(data.hold_chunks) ? data.hold_chunks : [];
    const [first, last] = range.map(numberOf);
    if (first !== undefined && last !== undefined) {
      holds.set(turn, [first, last]);
      voice.holding = turn;
    }
    show();
  };
  const warn = (kind: "idle" | "limit", data: Fields) => {
    if (!leaving) {
      const warning = {
        endsAt: Date.now() + (numberOf(data.remaining_ms) ?? 0),
        extendable: kind === "idle" || data.extendable === true,
        kind,
      };
      const others = voice.warnings.filter((item) => item.kind !== kind);
      voice.warnings = [...others, warning];
      changed();
    }
  };
  const calm = (kind: "idle" | "limit") => {
    voice.warnings = voice.warnings.filter((item) => item.kind !== kind);
    changed();
  };
  const act = (action: string, data: Fields) => {
    const turn = numberOf(data.turn_id) ?? 0;
    switch (action) {
      case "alignment": {
        const times = Array.isArray(data.char_start_times_ms)
          ? data.char_start_times_ms.flatMap((time) => numberOf(time) ?? [])
          : [];
        starts.set(turn, [...(starts.get(turn) ?? []), ...times]);
        break;
      }
      case "end": {
        const reason = endOf(textOf(data.reason));
        if (reason === "handoff") {
          leave(reason, true);
        } else {
          finish(reason);
        }
        break;
      }
      case "error": {
        fail(refusalProblem(textOf(data.code)));
        break;
      }
      case "idle_cleared": {
        calm("idle");
        break;
      }
      case "idle_warning": {
        warn("idle", data);
        break;
      }
      case "max_duration_cleared": {
        calm("limit");
        break;
      }
      case "max_duration_warning": {
        warn("limit", data);
        break;
      }
      case "speech_reset": {
        playback?.retire(turn, numberOf(data.through_chunk_id) ?? 0);
        transcriber.forget(turn);
        starts.delete(turn);
        changed();
        break;
      }
      case "transcript": {
        transcriber.read(data);
        changed();
        break;
      }
      case "turn_end": {
        voice.awaiting = false;
        if (data.interrupted === true) {
          interrupt(turn);
        } else {
          playback?.endTurn(turn);
        }
        break;
      }
      case "turn_start": {
        startTurn(turn, data);
        break;
      }
      default: {
        break;
      }
    }
  };

  /** Microphones come and go during a call. */
  const recover = async () => {
    if (isRestarting || !capture || leaving) {
      return;
    }
    restarts += 1;
    if (restarts > mostRestarts) {
      fail(problems.capture);
      return;
    }
    isRestarting = true;
    try {
      await capture.restart();
      capture.setMuted(voice.muted);
    } catch {
      fail(problems.capture);
    }
    isRestarting = false;
  };
  let clock = 0;
  const checkClock = () => {
    if (document.visibilityState !== "visible") {
      return;
    }
    if (audio.state !== "running") {
      playback?.resume();
    } else if (audio.currentTime === clock) {
      recover();
    }
    clock = audio.currentTime;
  };

  const renew = async () => {
    const path = `voice/sessions/${encodeURIComponent(id ?? "")}/token`;
    const until = Date.now() + 60_000;
    while (scope.active && Date.now() < until) {
      // oxlint-disable-next-line no-await-in-loop -- A new try waits for the one before it.
      const answer = await wire.call(path, {
        json: {},
        method: "POST",
        timeout: waits.request,
      });
      const token = readToken(answer);
      if (token?.id === id && token) {
        return token;
      }
      if (refusalOf(answer) === "voice_disabled") {
        finish("disabled");
        return;
      }
      if (!passing.has(answer.status)) {
        return;
      }
      const seconds = Number(answer.retryAfter ?? 1);
      // oxlint-disable-next-line no-await-in-loop -- The delay lies between two tries.
      await quietly(
        pause(wire.signal, Math.max(waits.renewal, (seconds || 1) * 1000))
      );
    }
  };
  const stopped = (code: number) => {
    if (leaving) {
      finish(leaving);
    } else if (code === closeCodes.restart) {
      finish("restart");
    } else if (code === closeCodes.end) {
      finish("client");
    } else {
      fail(problems.disconnected);
    }
  };

  const openAudio = async () => {
    const codec = await devices.chooseCodec();
    const speaker = await devices.openPlayback(audio, {
      codec,
      onBlocked(blocked) {
        if (voice.blocked !== blocked) {
          voice.blocked = blocked;
          changed();
        }
      },
      onEnd: endTurn,
      onProblem: () => fail(problems.unsupported),
      onStart() {
        barge.consider();
        show();
      },
    });
    playback = speaker;
    if (!scope.active) {
      speaker.close();
      return;
    }
    speaker.resume();
    const recorder = await devices.openCapture(audio, {
      codec,
      isActive: () => scope.active,
      onLevel: hooks.onLevel,
      onPacket: (packet) => transport?.send(packet),
      onProblem: () => recover(),
      onSpeech(speaking) {
        isSpeaking = speaking;
        barge.speak(speaking);
        show();
      },
    });
    capture = recorder;
    if (!scope.active) {
      recorder.close();
      return;
    }
    return codec;
  };
  const start = async () => {
    let codec: Awaited<ReturnType<typeof openAudio>>;
    try {
      codec = await openAudio();
    } catch (error) {
      fail(
        error instanceof Error ? captureProblem(error) : problems.unsupported
      );
      return;
    }
    if (!codec) {
      return;
    }
    const answer = await wire.call("voice/sessions", {
      json: { conversation_id: state.conversation ?? "" },
      method: "POST",
      timeout: waits.request,
    });
    const pass = readPass(answer);
    if (!scope.active) {
      if (pass && !wire.signal.aborted) {
        remove(pass.id);
      }
      return;
    }
    if (!pass) {
      fail(refusalProblem(refusalOf(answer)), answer);
      return;
    }
    ({ id } = pass);
    transport = createVoiceTransport({
      codec,
      heard: () => playback?.heard ?? 0,
      onAction: act,
      onAudio: play,
      onLost() {
        isLost = true;
        barge.release();
        voice.holding = undefined;
        voice.warnings = [];
        for (const turn of turns) {
          playback?.interrupt(turn);
        }
        turns.clear();
        show();
      },
      onReady() {
        isLost = false;
        if (voice.startedAt === undefined) {
          voice.startedAt = Date.now();
          hooks.onReady();
        }
        show();
      },
      onStop: stopped,
      pass,
      renew,
    });
    scope.interval(checkClock, waits.clock);
    transport.connect();
  };

  scope.listen(window, "pagehide", () => finish("client"));
  const onVisibility = () => {
    if (document.visibilityState === "hidden" && isHandheld()) {
      finish("client");
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  scope.add(() =>
    document.removeEventListener("visibilitychange", onVisibility)
  );
  start();

  return {
    /** Play the sound after a click. */
    enableAudio: () => playback?.resume(),
    end: finish,
    /** The service ended a call. It can be an older one. */
    ended(data: Fields) {
      if (id !== undefined && textOf(data.voice_session_id) === id) {
        finish(endOf(textOf(data.reason)));
      }
    },
    extend() {
      for (const { extendable, kind } of voice.warnings) {
        if (extendable) {
          transport?.extend(kind);
        }
      }
      // The service confirms the longer call, but not that someone is there.
      calm("idle");
    },
    /** The visitor goes on without waiting for the end of the reply. */
    interrupt() {
      const turn = playback?.turn;
      if (turn !== undefined && !leaving) {
        transport?.interrupt(turn, "manual");
        interrupt(turn);
      }
    },
    /** Whether the service still works on its reply or says it. */
    get isBusy() {
      return voice.awaiting || turns.size > 0 || isLost;
    },
    /** Let the agent finish, because something else takes over. */
    leave: (reason: VoiceEnd) => leave(reason),
    setMuted(muted: boolean) {
      voice.muted = muted;
      capture?.setMuted(muted);
      if (muted) {
        barge.speak(false);
        barge.release();
        isSpeaking = false;
        hooks.onLevel(0);
      }
      changed();
    },
    get speaking() {
      return playback?.turn;
    },
    /** How many characters of a reply of this length were heard. */
    spoken(length: number) {
      const turn = playback?.turn;
      const progress =
        turn === undefined ? undefined : playback?.progress(turn);
      if (!progress || progress.heard <= 0) {
        return 0;
      }
      const times = starts.get(turn ?? 0);
      if (times) {
        return times.filter((time) => time <= progress.heard).length;
      }
      const all = progress.final
        ? progress.all
        : Math.max(progress.all, length * characterTime);
      return Math.floor((length * progress.heard) / all);
    },
  };
};
export type VoiceCall = ReturnType<typeof createCall>;
