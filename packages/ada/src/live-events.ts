import { flagIn } from "./fields.js";
import type { ChatState, Context } from "./state.js";

type Link = Pick<ChatState, "link" | "live">;
const isGone = ({ link }: Link) => link === "failed" || link === "lost";
const isBack = (last: Link, next: Link) =>
  (last.link === "failed" || last.link === "reconnecting") &&
  next.link === undefined &&
  next.live;
const placeOf = ({ queue }: ChatState) =>
  queue?.unit === "people" ? queue.amount : undefined;

/** Events about a chat with an agent, for accounts that switched them on. */
export const createLiveEvents = ({
  account,
  publish,
  state,
}: Pick<Context, "account" | "publish" | "state">) => {
  const isOn = flagIn(account.features, "afmHandoffEvents") === true;
  let before = { ...state };

  /** Compare the state with the last one. */
  const check = () => {
    const last = before;
    before = { ...state };
    if (!isOn) {
      return;
    }
    const report = (name: string) =>
      publish(`LIVE_CHAT_PLATFORM_${name}`, {
        platform: state.platform ?? "unknown",
      });
    if (state.pending && !last.pending) {
      report("CONNECTING");
    }
    if (state.live !== last.live) {
      report(state.live ? "CONNECTED" : "ENDED");
    }
    const position = placeOf(state);
    if (position !== undefined && position !== placeOf(last)) {
      publish("LIVE_CHAT_QUEUE_POSITION", { queuePosition: position });
    }
    if (isBack(last, state)) {
      report("RECONNECTED");
    }
    if (isGone(state) && !isGone(last)) {
      report("CONNECTION_FAILURE");
    }
  };
  return {
    check,
    /** The conversation so far went to the agent. */
    transcriptSent() {
      if (isOn) {
        publish("LIVE_CHAT_SEND_TRANSCRIPT", {
          platform: state.platform ?? "unknown",
        });
      }
    },
  };
};
