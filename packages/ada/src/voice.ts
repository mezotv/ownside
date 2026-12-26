import type { Fields } from "@ownside/core/values";

import type { Sound } from "./sound.js";
import type { Context } from "./state.js";
import { createCall } from "./voice-call.js";
import type { VoiceCall } from "./voice-call.js";
import { voiceSupported } from "./voice-capture.js";
import {
  problems,
  refusalOf,
  retryTime,
  servesLanguage,
} from "./voice-rules.js";
import { isInCall } from "./voice-state.js";
import type {
  VoiceCaption,
  VoiceEnd,
  VoiceProblem,
  VoiceState,
} from "./voice-state.js";
import type { Answer } from "./wire.js";

export interface VoiceOptions {
  /** Whether the visitor has to answer something first. */
  isAsked: () => boolean;
  isHeadless: boolean;
  /** Read again what the service offers. */
  refresh: () => Promise<void>;
  /** Send what the service did not take into account as a text. */
  resend: (text: string) => void;
  sound: Sound;
}

const cues = { end: [784, 523], start: [523, 784] };
const waits = { disabled: 30_000, greeting: 10_000, turn: 10_000 };

const fresh = (
  phase: VoiceState["phase"],
  transcript: boolean,
  before: Iterable<string> = []
): VoiceState => ({
  awaiting: false,
  before: new Set(before),
  blocked: false,
  captions: [],
  muted: false,
  phase,
  transcript,
  warnings: [],
});

/** Offer calls with the agent and keep track of the one that runs. */
export const createVoice = (context: Context, options: VoiceOptions) => {
  const { changed, scope, session, state, transcript } = context;
  const { isAsked, isHeadless, resend, sound } = options;
  const isSupported = !isHeadless && voiceSupported();
  const listeners = new Set<(level: number) => void>();
  let call: VoiceCall | undefined;
  let conversation: string | undefined;
  let retryAt = 0;
  /** When the service switched calls off. */
  let disabledAt: number | undefined;
  let hasTranscript = true;
  let checks: (() => void)[] = [];

  const level = (value: number) => {
    for (const listener of listeners) {
      listener(value);
    }
  };
  const note = (reason?: VoiceEnd, duration?: number) => {
    const added = {
      after: transcript.all.at(-1)?.key,
      duration,
      id: crypto.randomUUID(),
      reason,
    };
    state.voiceNotes = [...state.voiceNotes, added];
    state.voiceOver =
      reason === "idle" || reason === "limit" ? added : undefined;
  };
  /** What had no effect stays visible until the next call. */
  const keepUnsent = () => {
    const { captions = [] } = state.voice ?? {};
    state.voiceUnsent = captions.filter(({ refused }) => refused);
  };
  const refresh = async () => {
    await options.refresh();
    const hasLanguages = (context.service.voiceLanguages ?? []).length > 0;
    const isOver = Date.now() - (disabledAt ?? 0) >= waits.disabled;
    if (disabledAt !== undefined && hasLanguages && isOver) {
      disabledAt = undefined;
      changed();
    }
  };
  const stop = (reason: VoiceEnd) => {
    const startedAt = state.voice?.startedAt;
    if (reason === "disabled") {
      disabledAt = Date.now();
    }
    call = undefined;
    keepUnsent();
    state.voice = undefined;
    state.voiceOver = undefined;
    state.announcement = "";
    if (reason === "conversation") {
      state.voiceUnsent = [];
    }
    if (startedAt !== undefined && scope.active) {
      note(reason, Date.now() - startedAt);
      sound.play(cues.end);
      refresh();
    }
    changed();
  };
  const fail = (problem: VoiceProblem, answer?: Answer) => {
    const hadStarted = state.voice?.startedAt !== undefined;
    const isRefused = answer && refusalOf(answer) === "language_unsupported";
    if (isRefused) {
      const { labels, service } = context;
      service.voiceLanguages = (service.voiceLanguages ?? []).filter(
        (item) => !labels.language.toLowerCase().startsWith(item.toLowerCase())
      );
    }
    if (answer?.status === 429) {
      retryAt = Math.max(retryAt, retryTime(answer.retryAfter));
      if (retryAt > Date.now()) {
        scope.timeout(changed, retryAt - Date.now());
      }
    }
    if (hadStarted) {
      stop("failed");
    }
    call = undefined;
    if (problem === problems.disabled) {
      disabledAt = Date.now();
    }
    state.voice = { ...fresh("failed", hasTranscript), problem };
    changed();
  };

  /** The visitor has something else to do than to talk to the bot. */
  const isReplaced = () =>
    isAsked() ||
    state.activating ||
    state.capture !== undefined ||
    state.list !== undefined ||
    state.live ||
    state.pending ||
    state.ended;
  const isOffered = () =>
    isSupported &&
    (call !== undefined ||
      isInCall(state.voice) ||
      (disabledAt === undefined &&
        !context.service.voiceBusy &&
        retryAt <= Date.now() &&
        servesLanguage(context) &&
        !isReplaced()));
  const isBlocked = () => state.outage !== "none";

  const begin = () => {
    const voice = fresh(
      "connecting",
      hasTranscript,
      transcript.all.map(({ key }) => key)
    );
    state.voice = voice;
    state.voiceUnsent = [];
    // The call announces its own messages.
    state.announcement = "";
    ({ conversation } = state);
    call = createCall(context, voice, {
      onEnd: stop,
      onFail: fail,
      onLevel: level,
      onReady() {
        note();
        sound.play(cues.start);
      },
    });
    changed();
  };
  /** The greeting comes first, so that the agent does not talk over it. */
  const beginAfterGreeting = () => {
    if (transcript.all.length > 0) {
      begin();
      return;
    }
    state.voice = fresh("connecting", hasTranscript);
    changed();
    const waiting = state.voice;
    const go = () => {
      if (state.voice === waiting && !call) {
        begin();
      }
    };
    const cancel = scope.timeout(go, waits.greeting);
    checks.push(() => {
      if (transcript.all.length > 0) {
        cancel();
        go();
      }
    });
  };
  const start = () => {
    if (!isOffered() || isInCall(state.voice) || isBlocked()) {
      return;
    }
    state.voiceOver = undefined;
    if (state.conversation === undefined) {
      fail(problems.generic);
    } else if (session.current?.voiceConsents?.includes(state.conversation)) {
      beginAfterGreeting();
    } else {
      state.voice = fresh("notice", hasTranscript);
      changed();
    }
  };
  const end = (reason: VoiceEnd = "client") => {
    if (call) {
      call.end(reason);
    } else if (state.voice) {
      state.voice = undefined;
      changed();
    }
  };

  return {
    /** The visitor agrees to the use of their voice in this conversation. */
    accept() {
      if (state.voice?.phase === "notice" && state.conversation) {
        session.agreeToVoice(state.conversation);
        beginAfterGreeting();
      }
    },
    /** React to what happens in the chat during a call. */
    check() {
      const pending = checks;
      checks = [];
      for (const check of pending) {
        check();
      }
      if (!state.voice || state.voice.phase === "failed") {
        return;
      }
      const isNew =
        conversation !== undefined &&
        call !== undefined &&
        state.conversation !== conversation;
      if (state.ended || (state.voice.phase === "notice" && !isOffered())) {
        end();
      } else if (isNew) {
        end("conversation");
      } else if (state.live || state.pending) {
        if (call) {
          call.leave("handoff");
        } else {
          end();
        }
      }
    },
    enableAudio: () => call?.enableAudio(),
    end,
    ended: (data: Fields) => call?.ended(data),
    extend: () => call?.extend(),
    interrupt: () => call?.interrupt(),
    get isBlocked() {
      return isBlocked();
    },
    get isOffered() {
      return isOffered();
    },
    /** This browser can make calls. The service tells whether it takes them. */
    isSupported,
    onLevel(listener: (level: number) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    resend(caption: VoiceCaption) {
      const { voice } = state;
      if (voice) {
        voice.captions = voice.captions.filter((item) => item !== caption);
      }
      state.voiceUnsent = state.voiceUnsent.filter((item) => item !== caption);
      resend(caption.text);
    },
    setMuted: (muted: boolean) => call?.setMuted(muted),
    /** Resolves when the agent has said its reply. */
    settled() {
      if (!call?.isBusy) {
        return;
      }
      const { promise, resolve } = Promise.withResolvers<null>();
      const cancel = scope.timeout(() => resolve(null), waits.turn);
      const check = () => {
        if (call?.isBusy) {
          checks.push(check);
        } else {
          cancel();
          resolve(null);
        }
      };
      checks.push(check);
      return promise;
    },
    get speaking() {
      return call?.speaking;
    },
    spoken: (length: number) => call?.spoken(length) ?? 0,
    start,
    toggleTranscript() {
      hasTranscript = !hasTranscript;
      if (state.voice) {
        state.voice.transcript = hasTranscript;
        changed();
      }
    },
  };
};
export type Voice = ReturnType<typeof createVoice>;
