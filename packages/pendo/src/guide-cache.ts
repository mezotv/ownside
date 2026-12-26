import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import type { StoredStep } from "./guide-state.js";

interface CachedGuide {
  expires: number;
  guide: Fields & { id: string };
  visitorId: string;
}
const area = "guides";
/** How long guides wait for a database that another tab holds. */
const openLimit = 500;
export const databaseOf = (apiKey: string) => `pendo-${apiKey}`;
const asPromise = <Result>(request: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  request.addEventListener("success", () => resolve(request.result), {
    once: true,
  });
  request.addEventListener(
    "error",
    () => reject(request.error ?? new Error("The database failed")),
    { once: true }
  );
  return promise;
};
const stepsOf = (guide: Fields | undefined) =>
  listOf(guide?.steps).map((step) => fieldsOf(step));
/**
 * Keep guides so that the server only sends those that changed. Lives in memory, or in
 * IndexedDB when the account asks for it.
 */
export const createGuideCache = ({
  apiKey,
  config,
  report,
  signal,
}: Context) => {
  let isEnabled = config.flag("cacheGuides");
  let isPersistent = config.flag("cacheGuidesPersistent");
  const lifetime = () => config.number("cacheGuidesTimeout", 600_000);
  /** What the answer and this browser said about each step, for the first event of it. */
  const seen = new Map<string, Fields>();
  let known: Map<string, CachedGuide> | undefined;
  let database: IDBDatabase | undefined;
  const fail = (error: Error) => {
    isPersistent = false;
    database = undefined;
    report("Pendo could not keep guides in the database", error);
  };
  const connect = async () => {
    try {
      const request = indexedDB.open(databaseOf(apiKey), 1);
      request.addEventListener("upgradeneeded", () => {
        request.result.createObjectStore(area, { keyPath: "guide.id" });
      });
      const opened = await asPromise(request);
      if (signal.aborted) {
        opened.close();
        return;
      }
      database = opened;
      // Another tab deletes the database. Go on in memory, because it waits for this.
      opened.addEventListener(
        "versionchange",
        () => {
          isPersistent = false;
          database = undefined;
          opened.close();
        },
        { once: true }
      );
      signal.addEventListener("abort", () => opened.close(), { once: true });
    } catch (error) {
      fail(errorOf(error));
    }
  };
  const open = async () => {
    if (!isPersistent || database || signal.aborted) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    const cancel = later(signal, openLimit, () => resolve(null));
    await Promise.race([connect(), promise]);
    cancel();
  };
  const save = async (item: CachedGuide) => {
    try {
      if (database && !signal.aborted) {
        await asPromise(
          database.transaction([area], "readwrite").objectStore(area).put(item)
        );
      }
    } catch (error) {
      fail(errorOf(error));
    }
  };
  const load = async () => {
    if (known) {
      return known;
    }
    known = new Map();
    await open();
    try {
      // SAFETY: This store only holds what `save` wrote.
      const stored = database
        ? ((await asPromise(
            database.transaction([area]).objectStore(area).getAll()
          )) as CachedGuide[])
        : [];
      for (const item of stored) {
        if (item.expires > Date.now()) {
          known.set(item.guide.id, item);
        }
      }
    } catch (error) {
      fail(errorOf(error));
    }
    return known;
  };
  addEventListener(
    "securitypolicyviolation",
    ({ blockedURI }) => {
      if (blockedURI.includes("/data/guide.json")) {
        isEnabled = false;
      }
    },
    { signal }
  );
  return {
    /** Put back the guides that the server only named, and keep the others. */
    async complete(guides: Fields[], visitorId: string) {
      const items = isEnabled ? await load() : undefined;
      seen.clear();
      return guides.flatMap((guide): Fields[] => {
        const id = textOf(guide.id);
        if (!id) {
          return [];
        }
        const kept = items?.get(id)?.guide;
        const isNamed = Object.keys(guide).length === 1;
        for (const step of stepsOf(isNamed ? kept : guide)) {
          const cached = stepsOf(kept).find((item) => item.id === step.id);
          seen.set(`${id}:${String(step.id)}`, {
            payload_seen_state: isNamed ? null : (step.seenState ?? null),
            ...(isPresent(cached?.seenState) && {
              cached_seen_state: cached.seenState,
            }),
          });
        }
        if (isNamed) {
          return kept ? [structuredClone(kept)] : [];
        }
        const item = {
          expires: Date.now() + lifetime(),
          guide: { ...structuredClone(guide), id },
          visitorId,
        };
        items?.set(id, item);
        void save(item);
        return [guide];
      });
    },
    /** What this browser has, for the request. */
    async list(visitorId: string) {
      if (!isEnabled) {
        return [];
      }
      const items = await load();
      return [...items.values()]
        .filter(
          (item) => item.expires > Date.now() && item.visitorId === visitorId
        )
        .map(({ guide }): Fields => ({
          id: guide.id,
          language: guide.language,
          lastUpdatedAt: numberOf(guide.lastUpdatedAt),
        }));
    },
    seenStates: (guideId: string, stepId: string) =>
      seen.get(`${guideId}:${stepId}`),
    update({ guideId, guideStepId, state, time, ...rest }: StoredStep) {
      const item = known?.get(guideId);
      const step = stepsOf(item?.guide).find(({ id }) => id === guideStepId);
      if (item && step) {
        Object.assign(step, { lastSeenAt: time, seenState: state });
        for (const name of [
          "destinationStepId",
          "dismissCount",
          "seenReason",
          "snoozeEndTime",
        ]) {
          step[name] = rest[name] ?? step[name];
        }
        void save(item);
      }
    },
  };
};
export type GuideCache = ReturnType<typeof createGuideCache>;
