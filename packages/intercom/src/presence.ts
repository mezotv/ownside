import { every } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";
import { numberOf, textOf } from "@ownside/core/values";

import { cookieNames, saveIdentityCookies } from "./cookies.js";
import type { Stored } from "./cookies.js";
import type { Services } from "./services.js";

/** How often a sign of the visitor counts, and how long one lasts. */
const throttle = 1000;
const absence = 5000;
/** A session is extended when it ends within this many seconds. */
const lastMinutes = 900;

export interface PresenceHandlers {
  /** Another tab of the site started a session that this page did not know. */
  adopted: (first: boolean) => void;
  /** The visitor's cookies are gone, so the session of this page is over. */
  gone: () => void;
  /** The visitor came back to the page. */
  present: () => void;
}

/** Follow whether the visitor is there, and keep the session of the page current. */
export const followPresence = (
  { data, session, signal }: Services,
  stored: Stored,
  { adopted, gone, present }: PresenceHandlers
) => {
  const { appId, state } = session;
  let last = 0;
  let known = false;

  const identified = () => {
    const { email, intercom_user_jwt: jwt, user_id: user } = state.identity;
    return Boolean(email || jwt || user);
  };
  const extend = async (left: number) => {
    if (left > lastMinutes || !state.anonymousSession) {
      return;
    }
    const answer = await session.read("/extend_session");
    const next = textOf(answer?.anonymous_session);
    const expiry = numberOf(answer?.session_expiry);
    if (next && expiry && !signal.aborted) {
      state.anonymousSession = next;
      data.ping = {
        ...data.ping,
        anonymous_session: next,
        session_expiry: expiry,
      };
      saveIdentityCookies(appId, data.ping, state.settings, stored);
    }
  };
  /** Take over the session that another tab stored. */
  const adopt = () => {
    const shared = readCookie(cookieNames(appId).session);
    if (shared && shared !== state.anonymousSession) {
      const first = !state.anonymousSession;
      state.anonymousSession = shared;
      adopted(first && Boolean(state.anonymousId) && !identified());
    }
  };
  const lostVisitor = () => {
    if (identified()) {
      return false;
    }
    const found = readCookie(cookieNames(appId).visitor) !== undefined;
    const lost = known && !found;
    known = found;
    return lost;
  };
  const arrive = () => {
    if (lostVisitor()) {
      gone();
      return;
    }
    const expiry = numberOf(data.ping.session_expiry);
    if (expiry) {
      void extend(expiry - Math.floor(Date.now() / 1000));
    }
    adopt();
    if (expiry && Date.now() / 1000 >= expiry) {
      state.anonymousSession = undefined;
      stored.session = undefined;
    }
    present();
  };

  const leave = () => {
    data.present = false;
  };
  const notice = () => {
    const now = Date.now();
    if (now - last < throttle) {
      return;
    }
    last = now;
    if (!data.present) {
      data.present = true;
      arrive();
    }
  };
  for (const name of ["mousemove", "click", "keyup", "focus"]) {
    document.addEventListener(name, notice, { passive: true, signal });
  }
  window.addEventListener("blur", leave, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        notice();
      } else {
        leave();
      }
    },
    { signal }
  );
  every(signal, absence, () => {
    if (Date.now() - last >= absence) {
      leave();
    }
  });
};
