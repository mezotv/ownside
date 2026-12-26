import type { LabelKey } from "./english.js";

export type VoiceRole = "agent" | "user";
/** Something that was said, until its message arrives in the conversation. */
export interface VoiceCaption {
  final: boolean;
  /** The messages that were there before the visitor spoke. */
  known?: ReadonlySet<string> | undefined;
  /** The visitor can send it again as a text. */
  retry: boolean;
  /** The service did not take it into account. */
  refused: boolean;
  role: VoiceRole;
  text: string;
  turn?: number | undefined;
  utterance?: string | undefined;
}
export interface VoiceProblem {
  key: LabelKey;
  /** Trying again can help. */
  retry: boolean;
  title?: LabelKey | undefined;
}
export type VoiceEnd =
  | "client"
  | "conversation"
  | "disabled"
  | "failed"
  | "handoff"
  | "idle"
  | "limit"
  | "lost"
  | "other"
  | "restart";
export interface VoiceWarning {
  endsAt: number;
  extendable: boolean;
  kind: "idle" | "limit";
}

export interface VoiceState {
  /** The service knows what the visitor said and prepares its reply. */
  awaiting: boolean;
  /** The messages from before the call, which it does not show. */
  before: ReadonlySet<string>;
  /** The browser waits for a click before it plays sound. */
  blocked: boolean;
  captions: VoiceCaption[];
  /** The agent says a line that fills the wait for its reply. */
  holding?: number | undefined;
  muted: boolean;
  phase:
    | "connecting"
    | "failed"
    | "listening"
    | "notice"
    | "reconnecting"
    | "speaking";
  problem?: VoiceProblem | undefined;
  startedAt?: number | undefined;
  /** The conversation stays visible during the call. */
  transcript: boolean;
  /** The call ends soon unless the visitor extends it. */
  warnings: readonly VoiceWarning[];
}

/** A line in the conversation about the start or the end of a call. */
export interface VoiceNote {
  /** The last message before it. */
  after?: string | undefined;
  duration?: number | undefined;
  id: string;
  reason?: VoiceEnd | undefined;
}

/** The warning about the end that comes first. */
export const nextWarning = (voice: VoiceState | undefined) => {
  const [first, second] = voice?.warnings ?? [];
  if (!first || !second) {
    return first ?? second;
  }
  if (first.endsAt === second.endsAt) {
    return first.kind === "limit" ? first : second;
  }
  return first.endsAt < second.endsAt ? first : second;
};
export const isInCall = (voice: VoiceState | undefined) =>
  voice !== undefined && voice.phase !== "failed" && voice.phase !== "notice";
