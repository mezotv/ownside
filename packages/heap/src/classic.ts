import { fieldsOf, isFields, numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import { cookieLifetime, sessionLength } from "./limits.js";

const orBlank = (value: Value) => value ?? "";
/** Read the session that version 4 of Heap's library kept in its own cookie. */
const sessionOf = (id: Value, stored: Fields): Fields => {
  const now = Date.now();
  const time = stored.time ?? now;
  return {
    lastEventTime: id ? now : undefined,
    sessionId: id,
    sessionProperties: {
      id,
      initial_pageview_info: {
        id: "",
        time,
        url: {
          domain: orBlank(stored.domain),
          hash: orBlank(stored.hash),
          path: orBlank(stored.path),
          query: orBlank(stored.query),
        },
      },
      referrer: orBlank(stored.referrer),
      time,
      utm: {
        campaign: orBlank(stored.campaign),
        content: orBlank(stored.content),
        medium: orBlank(stored.medium),
        source: orBlank(stored.source),
        term: orBlank(stored.term),
      },
    },
  };
};

/** The cookies of Heap's older library. A page can keep them for other tools. */
export class ClassicCookies {
  readonly #engine: Engine;
  constructor(engine: Engine) {
    this.#engine = engine;
  }
  get #isKept() {
    return this.#engine.settings.classicSDKCompatibility;
  }
  /** Take over the visitor of the older library. */
  migrate() {
    const { cookies, eventProperties, visitor } = this.#engine;
    const { identity, sessionId, userId, ...rest } = fieldsOf(this.#read("id"));
    if (userId || sessionId || identity || Object.keys(rest).length > 0) {
      const session = this.#read("ses_props");
      visitor.update({
        identity,
        userId,
        ...(sessionId !== visitor.sessionId &&
          isFields(session) &&
          sessionOf(sessionId, session)),
      });
      if (!this.#isKept) {
        cookies.remove(this.#name("id"));
        cookies.remove(this.#name("ses_props"));
      }
    }
    const properties = this.#read("props");
    if (isFields(properties)) {
      eventProperties.clear();
      eventProperties.add(properties);
      if (!this.#isKept) {
        cookies.remove(this.#name("props"));
      }
    }
  }
  update({ identity, sessionId, sessionProperties, userId }: Fields) {
    if (!this.#isKept) {
      return;
    }
    this.#write("id", [
      ["userId", userId],
      ["sessionId", sessionId],
      ["identity", identity],
    ]);
    if (!isFields(sessionProperties)) {
      this.#engine.cookies.remove(this.#name("ses_props"));
      return;
    }
    const utm = fieldsOf(sessionProperties.utm);
    const pageview = fieldsOf(sessionProperties.initial_pageview_info);
    const url = fieldsOf(pageview.url);
    const members: [string, Value][] = [
      ["ts", sessionProperties.time],
      ["r", sessionProperties.referrer],
      ["us", utm.source],
      ["um", utm.medium],
      ["ut", utm.term],
      ["uc", utm.content],
      ["ua", utm.campaign],
      ["d", url.domain],
      ["h", url.path],
      ["q", url.query],
      ["g", url.hash],
    ];
    this.#write(
      "ses_props",
      members.filter(([, value]) => value !== ""),
      sessionLength
    );
  }
  updateEventProperties(properties: Fields) {
    if (this.#isKept) {
      this.#write("props", Object.entries(properties));
    }
  }
  touch(time: number) {
    const { cookies } = this.#engine;
    const session = cookies.get(this.#name("ses_props"));
    if (this.#isKept && numberOf(time) && session) {
      cookies.set(this.#name("ses_props"), session, { expires: time });
    }
  }
  remove() {
    for (const kind of ["id", "ses_props", "props"]) {
      this.#engine.cookies.remove(this.#name(kind));
    }
  }

  #name(kind: string) {
    return `_hp2_${kind}.${this.#engine.envId}`;
  }
  #read(kind: string) {
    return this.#engine.cookies.get(this.#name(kind));
  }
  #write(
    kind: string,
    members: readonly (readonly [string, Value])[],
    expires = cookieLifetime
  ) {
    // Text goes into the cookie as it is, without short names.
    const text = JSON.stringify(Object.fromEntries(members));
    this.#engine.cookies.set(this.#name(kind), text, { expires });
  }
}
