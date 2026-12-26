import { randomId } from "@ownside/core/crypto";

import type { ConsentKeeper } from "./consent.js";
import { build, visitRoutes } from "./protocol.js";
import { forget, readSaved, readTab, save, writeTab } from "./store.js";
import type { VisitDetails } from "./visit.js";
import type { VisitorKeeper } from "./visitor.js";
import type { Wire } from "./wire.js";

const lifetime = 30 * 60_000;
interface Session {
  id: string;
  last: number;
}
const isLive = (session: Session | undefined): session is Session =>
  session !== undefined && Date.now() - session.last < lifetime;
const readSession = (read: (name: string) => string | null) => {
  const id = read("sid");
  const last = read("la");
  return id && last !== null && !Number.isNaN(Number(last))
    ? { id, last: Number(last) }
    : undefined;
};
/** Whether Default already knows that the session's visitor accepts marketing. */
const markOf = (text: string | null) => {
  const [mark = ""] = text?.split(":") ?? [];
  return mark === "pending" || mark === "sent" ? mark : "absent";
};

interface SessionOptions {
  consent: ConsentKeeper;
  details: VisitDetails;
  visitor: VisitorKeeper;
  wire: Wire;
}

/** Sessions last until 30 minutes without activity. The tabs of a site share one. */
export const sessionKeeper = ({
  consent,
  details,
  visitor,
  wire,
}: SessionOptions) => {
  let current: Session | undefined;
  /** False for a session that began without analytics consent, which was not reported. */
  let isReported = false;
  let displaced: string | undefined;
  let awaited: string | true | undefined;
  let marks: { lrCookie: string; lrTab: string } | undefined;

  const isAllowed = () => consent.state.analytics;
  const own = (id: string) => ({
    anonymousId: visitor.id,
    publicKey: wire.publicKey,
    sessionId: id,
  });
  const write = (session: Session) => {
    if (isAllowed()) {
      save("sid", session.id);
      save("la", String(session.last));
    }
  };
  const mark = (state: "pending" | "sent", id: string) => {
    awaited = state === "pending" ? id : undefined;
    save("lr", `${state}:${id}`);
  };
  const expire = ({ id, last }: Session) => {
    if (isAllowed()) {
      wire.beacon(visitRoutes.sessionEnd, {
        ...own(id),
        build,
        endedAt: last,
        reason: "timeout",
      });
    }
    writeTab("sid", null);
    writeTab("la", null);
  };
  /** Continue a session of this tab or another one. */
  const adopt = () => {
    if (!isAllowed()) {
      return isLive(current)
        ? { from: "tab" as const, session: current }
        : undefined;
    }
    const saved = readSession(readSaved);
    const tab = readSession(readTab);
    if (isLive(saved)) {
      if (tab && tab.id !== saved.id) {
        displaced = tab.id;
        if (!isLive(tab)) {
          expire(tab);
        }
      }
      if (!isLive(current) || saved.last >= current.last) {
        current = saved;
        isReported = true;
        write(saved);
        return { from: "cookie" as const, session: saved };
      }
      return { from: "tab" as const, session: current };
    }
    const live = isLive(tab) ? tab : current;
    if (!isLive(live)) {
      return;
    }
    if (live === tab) {
      isReported = true;
      live.last = Date.now();
      write(live);
    }
    current = live;
    return { from: "tab" as const, session: live };
  };
  const begin = () => {
    const stale =
      current ??
      (isAllowed()
        ? (readSession(readTab) ?? readSession(readSaved))
        : undefined);
    if (stale) {
      expire(stale);
    }
    displaced = undefined;
    marks = undefined;
    current = { id: randomId(), last: Date.now() };
    isReported = isAllowed();
    if (isReported) {
      write(current);
      const { id, last } = current;
      wire.beacon(visitRoutes.sessionStart, {
        ...own(id),
        ...details.page(),
        ...consent.fields,
        build,
        pageTitle: details.title(),
        startedAt: last,
      });
      mark(
        consent.state.marketing && wire.isCapturing ? "sent" : "pending",
        id
      );
    }
    return current;
  };
  const refresh = () => {
    if (current) {
      current.last = Date.now();
      if (isAllowed()) {
        save("la", String(current.last));
      }
    }
  };
  /** Note activity. A session that has ended is replaced. */
  const touch = () => {
    if (isLive(current)) {
      refresh();
      return { id: current.id, isNew: false };
    }
    const shared = isAllowed() ? adopt() : undefined;
    if (shared) {
      refresh();
      return { id: shared.session.id, isNew: false };
    }
    return { id: begin().id, isNew: true };
  };
  const drop = () => {
    current = undefined;
    isReported = false;
    writeTab("sid", null);
    writeTab("la", null);
  };
  return {
    drop,
    forget() {
      drop();
      awaited = undefined;
      displaced = undefined;
      marks = undefined;
      for (const name of ["sid", "la", "lr"]) {
        forget(name);
      }
    },
    get id() {
      const shared = readSaved("sid");
      if (current && (!shared || shared === current.id)) {
        return current.id;
      }
      return adopt()?.session.id ?? current?.id ?? begin().id;
    },
    /** The page closes. The session goes on if the visitor returns. */
    leave() {
      if (current && isAllowed()) {
        refresh();
        wire.beacon(visitRoutes.sessionEnd, {
          ...own(current.id),
          ...consent.fields,
          build,
          endedAt: current.last,
          reason: "page_unload",
        });
      }
    },
    refresh,
    /** Marketing consent arrived. Remember what Default knew before it. */
    requestReveal() {
      if (!isAllowed()) {
        return;
      }
      const saved = readSaved("lr");
      const id = readSession(readSaved)?.id ?? current?.id;
      if (id && saved === `sent:${id}`) {
        return;
      }
      marks ??= { lrCookie: markOf(saved), lrTab: markOf(readTab("lr")) };
      if (id) {
        mark("pending", id);
      } else {
        awaited = true;
      }
    },
    /** Tell Default that a visitor accepted marketing after the session began. */
    reveal() {
      const { analytics, marketing } = consent.state;
      if (!analytics || !marketing || !wire.isCapturing) {
        return;
      }
      if (current && !isReported) {
        current = undefined;
        touch();
        return;
      }
      const tabId = displaced ?? readTab("sid") ?? undefined;
      const lr = {
        lrCookie: marks?.lrCookie ?? markOf(readSaved("lr")),
        lrTab: marks?.lrTab ?? markOf(readTab("lr")),
      };
      const shared = adopt();
      if (!shared) {
        if (awaited) {
          awaited = undefined;
          touch();
        }
        return;
      }
      const { id } = shared.session;
      const saved = readSaved("lr") ?? readTab("lr");
      if (
        saved !== `sent:${id}` &&
        (awaited === true || awaited === id || saved === `pending:${id}`)
      ) {
        mark("sent", id);
        wire.beacon(visitRoutes.reveal, {
          ...own(id),
          ...lr,
          ...consent.fields,
          build,
          identitySource: shared.from,
          pageUrl: location.href,
          tabSessionId: tabId === id ? undefined : tabId,
        });
      }
    },
    start() {
      if (!adopt()) {
        begin();
      }
    },
    touch,
  };
};
export type SessionKeeper = ReturnType<typeof sessionKeeper>;
