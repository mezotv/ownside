import { quietly } from "@ownside/core/async";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "./context.js";
import { createId, siteOf } from "./ids.js";
import { createRecord, names } from "./store.js";

/** The person behind this browser. The ID lives in a cookie for two years. */
export const createVisitor = ({
  cookies,
  queue,
  settings,
  signal,
  socket,
}: Context) => {
  const record = createRecord(names.visitor);
  const siteId = settings.getSiteId();
  let visitorId: string | undefined;
  let customUserId: string | undefined;

  const create = (known?: string) => {
    const served = new Date(
      textOf(settings.get("serverTime")) ?? Number(settings.get("serverTime"))
    );
    const time = Number.isNaN(served.getTime())
      ? settings.getCurrentServerTime()
      : served.getTime();
    const uid = known || createId(siteId, time);
    record.reset();
    cookies.write(names.uid, uid);
    return uid;
  };
  /** A user ID can already belong to a visitor from another device. */
  const lookUp = async (userId: string) => {
    const current = cookies.read(names.uid);
    const reply = await socket.send("uid", {
      k: settings.get("site.endpointKey"),
      siteId,
      userId,
    });
    if (signal.aborted) {
      return;
    }
    const found = reply.status === 200 ? textOf(reply.uid) : undefined;
    if (found && found !== current) {
      create(found);
    }
    return found ?? current;
  };
  const report = (
    uid: string | undefined,
    userId?: string | null,
    meta?: Fields
  ) => {
    visitorId = uid && siteOf(uid) === siteId ? uid : create();
    customUserId = userId || customUserId;
    const visitor = {
      customUserId: userId,
      ip: settings.get("ip"),
      meta,
      uid: visitorId,
    };
    queue.push("visitors", visitor, { type: "i" });
    return visitor;
  };

  if (location.hostname !== cookies.domain()) {
    cookies.removeHostOnly(names.uid);
    cookies.removeHostOnly(names.visits);
  }
  report(cookies.read(names.uid));
  if (!record.exists()) {
    record.reset();
  }

  return {
    countVisit() {
      const visits = Math.trunc(Number(cookies.read(names.visits) ?? "0"));
      cookies.write(names.visits, String(visits + 1));
      const now = settings.getCurrentServerTime();
      if (visits === 0) {
        record.set("firstVisit", now);
      }
      record.set("lastVisit", now);
    },
    get customUserId() {
      return customUserId;
    },
    getVisitCount: () =>
      Math.trunc(Number(cookies.read(names.visits) ?? "")) || 1,
    getVisitorId: () => visitorId,
    async identify(userId?: string | null, meta?: Fields) {
      const name = meta?.name;
      if (name && textOf(name) === undefined) {
        return;
      }
      if (!userId) {
        return report(cookies.read(names.uid), userId, meta);
      }
      // Without an answer Lucky Orange cannot know whose visit this is.
      const found = await quietly(lookUp(userId).then((uid) => ({ uid })));
      return found && !signal.aborted
        ? report(found.uid, userId, meta)
        : undefined;
    },
  };
};
export type Visitor = ReturnType<typeof createVisitor>;
