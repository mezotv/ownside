import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Core } from "./core.js";
import type { ActiveCall } from "./options.js";

const talkPath = "/api/v2/channels/talk_embeddables/messaging";
const sessionPath =
  "/api/v2/channels/voice/talk_embeddables/messaging_access_token";

export type CallState = "asking" | "calling" | "connected" | "failed" | "busy";

/** Calls to the account's phone line. The page brings the calling library. */
export const createVoice = (core: Core) => {
  const { config, options, rest, state } = core;
  let call: ActiveCall | undefined;
  let status: CallState | undefined;
  let muted = false;
  /** Grows when a call ends, so that one still in preparation is not placed. */
  let attempt = 0;

  const set = (next: CallState | undefined) => {
    status = next;
    core.changed();
  };
  const end = () => {
    attempt += 1;
    call?.hangUp();
    call = undefined;
    muted = false;
    set(undefined);
  };
  const tokenFor = async (lineId: string) => {
    const { jwt, sessionToken, userId, viaPage } = state.credentials;
    const authorization = jwt
      ? `Bearer ${jwt}`
      : `Basic ${btoa(`${userId}:${sessionToken}`)}`;
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    const body: Fields = {
      lineId,
      appId: config.appId,
      appUserId: userId,
      ...(!viaPage && { authorization }),
      source: "messaging",
      ...(state.activeId && { conversationId: state.activeId }),
    };
    const { data } = await rest.send({
      body,
      hosted: true,
      method: "POST",
      path: viaPage ? sessionPath : `${talkPath}/access_token`,
    });
    const token = textOf(data.token);
    if (!token) {
      throw new Error("Zendesk sent no token for the call");
    }
    return token;
  };
  return {
    end,
    mute() {
      muted = !muted;
      call?.mute(muted);
      core.changed();
    },
    get muted() {
      return muted;
    },
    /** Ask whether someone can answer, then hand the call to the page. */
    async start(allowed: () => Promise<boolean>, lineId = "default") {
      const { dial } = options;
      if (!dial || status) {
        return;
      }
      set("asking");
      const own = attempt;
      const ended = () => own !== attempt || core.signal.aborted;
      try {
        const { data } = await rest.send({
          hosted: true,
          path: `${talkPath}/status`,
          query: { lineId },
        });
        if (ended()) {
          return;
        }
        const availability = textOf(data.availability) ?? "";
        if (/offline|unavailable/iu.test(availability)) {
          set("busy");
          return;
        }
        const asks = textOf(data.recordingConsent)?.startsWith("opt_") ?? false;
        const agreed = asks ? await allowed() : undefined;
        if (ended()) {
          return;
        }
        const token = await tokenFor(lineId);
        if (ended()) {
          return;
        }
        set("calling");
        call = dial(
          {
            lineId,
            token,
            ...(agreed !== undefined && {
              recordingConsent: agreed ? "opted_in" : "opted_out",
            }),
          },
          {
            onConnect: () => set("connected"),
            onEnd: () => {
              call = undefined;
              set(undefined);
            },
            onFail: () => {
              call = undefined;
              set("failed");
            },
          }
        );
      } catch {
        if (!ended()) {
          set("failed");
        }
      }
    },
    get status() {
      return status;
    },
  };
};
export type Voice = ReturnType<typeof createVoice>;
