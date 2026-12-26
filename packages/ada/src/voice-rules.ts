import { fieldsOf, textOf } from "@ownside/core/values";

import type { Context, LabelKey } from "./state.js";
import type { VoiceEnd, VoiceProblem } from "./voice-state.js";
import type { Answer } from "./wire.js";

const problem = (
  key: LabelKey,
  retry = true,
  title?: LabelKey
): VoiceProblem => ({ key, retry, title });

export const problems = {
  capture: problem("VOICE_ERROR_CAPTURE_FAILED"),
  denied: problem("VOICE_MIC_BLOCKED_BODY", true, "VOICE_MIC_BLOCKED_TITLE"),
  disabled: problem("VOICE_MODE_DISABLED", false),
  disconnected: problem("VOICE_ERROR_DISCONNECTED"),
  generic: problem("VOICE_ERROR_GENERIC"),
  linesBusy: problem("VOICE_ERROR_LINES_BUSY"),
  policy: problem("VOICE_MIC_POLICY_BODY", false, "VOICE_MIC_POLICY_TITLE"),
  unsupported: problem("VOICE_ERROR_UNSUPPORTED"),
};
const full = new Set<string | undefined>([
  "rate_limited",
  "voice_budget_exhausted",
  "voice_capacity_full",
  "voice_session_limit",
]);

/** Why the service refused a call. */
export const refusalOf = ({ body }: Answer) =>
  textOf(fieldsOf(fieldsOf(body).error).code);
export const refusalProblem = (code: string | undefined) => {
  if (code === "voice_disabled") {
    return problems.disabled;
  }
  return full.has(code) ? problems.linesBusy : problems.generic;
};

/** The microphone can be out of reach because of the page or because of the visitor. */
export const captureProblem = (error: Error) => {
  const { message, name } = error;
  if (
    name === "SecurityError" ||
    (name === "NotAllowedError" &&
      /(?:feature|permissions)[ -]policy/iu.test(message))
  ) {
    return problems.policy;
  }
  if (name === "NotAllowedError") {
    return problems.denied;
  }
  return name === "TimeoutError" ? problems.disconnected : problems.unsupported;
};

const ends = new Map<string, VoiceEnd>([
  ["client_end", "client"],
  ["conversation_reset", "conversation"],
  ["error", "failed"],
  ["grace_expired", "lost"],
  ["handoff", "handoff"],
  ["idle_timeout", "idle"],
  ["max_duration", "limit"],
  ["resume_unavailable", "lost"],
  ["voice_box_draining", "restart"],
  ["voice_disabled", "disabled"],
]);
export const endOf = (reason: string | undefined): VoiceEnd =>
  ends.get(reason ?? "") ?? "other";

/** When a call can be tried again, in milliseconds. */
export const retryTime = (value: string | undefined, now = Date.now()) => {
  const text = value?.trim() ?? "";
  const time = /^\d+$/u.test(text)
    ? now + Number(text) * 1000
    : Date.parse(/[a-z]/iu.test(text) ? text : "");
  return Number.isFinite(time) && time > now ? time : 0;
};

/** The languages of the service can leave out the region. */
export const servesLanguage = ({ labels, service }: Context) => {
  const language = labels.language.toLowerCase();
  const [base] = language.split("-");
  return (
    service.voiceLanguages?.some((item) =>
      [base, language].includes(item.toLowerCase())
    ) === true
  );
};
