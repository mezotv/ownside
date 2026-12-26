import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";

import type { GuideIdentity } from "./identity.js";
import { guarded, isBoolean, isItems, isNumeric, isString } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Sink } from "./sink.js";

const statuses = [
  "not_started",
  "in_progress",
  "completed",
  "dismissed",
  "ended",
] as const;
export type GuideStatus = (typeof statuses)[number];
interface Progress {
  completedAt?: number | undefined;
  currentActionID?: string | undefined;
  currentActionPosition?: number | undefined;
  currentStepID?: string | undefined;
  dismissedAt?: number | undefined;
  firstSeenAt?: number | undefined;
  hasAnswers?: boolean | undefined;
  lastShownAt?: number | undefined;
  submissionID?: string | undefined;
}
export interface GuideState extends Progress {
  guideID: string;
  mutationID: string;
  stateChangedAt: number;
  status: GuideStatus;
  version: 1;
}
export type GuideChange = Progress & { status?: GuideStatus };
/** Steps of each guide, to recognize stored steps that are gone. */
export type KnownSteps = ReadonlyMap<string, readonly string[]>;

const isTime = (value: Item) =>
  isNumeric(value) && Number.isFinite(value) && value >= 0;
const isText = (value: Item) => isString(value) && value.length > 0;
const checks = {
  completedAt: isTime,
  currentActionID: isText,
  currentActionPosition: (value: Item) =>
    isNumeric(value) && Number.isInteger(value) && value >= 1,
  currentStepID: isText,
  dismissedAt: isTime,
  firstSeenAt: isTime,
  hasAnswers: isBoolean,
  lastShownAt: isTime,
  submissionID: isText,
} satisfies Record<keyof Progress, (value: Item) => boolean>;
const progressFields = Object.entries(checks);

const stateFields = [
  "version",
  "guideID",
  "status",
  "stateChangedAt",
  "mutationID",
  ...Object.keys(checks),
];
const isState = (value: Items): value is GuideState & Items =>
  value.version === 1 &&
  isText(value.guideID) &&
  statuses.some((name) => name === value.status) &&
  isTime(value.stateChangedAt) &&
  isText(value.mutationID) &&
  progressFields.every(
    ([name, check]) => value[name] === undefined || check(value[name])
  );
/** Take over only the known fields of a valid state. */
const readState = (value: Item, wantedID?: string): GuideState | undefined => {
  if (!isItems(value)) {
    return;
  }
  const state: Items = Object.fromEntries(
    stateFields
      .filter((name) => value[name] !== undefined)
      .map((name) => [name, value[name]])
  );
  return isState(state) &&
    (wantedID === undefined || state.guideID === wantedID)
    ? state
    : undefined;
};
const isNewer = (state: GuideState, other: GuideState | undefined) =>
  !other ||
  state.stateChangedAt > other.stateChangedAt ||
  (state.stateChangedAt === other.stateChangedAt &&
    state.mutationID > other.mutationID);
const latest = (...times: (number | undefined)[]) => {
  const known = times.filter((time) => time !== undefined);
  return known.length > 0 ? Math.max(...known) : undefined;
};
const earliest = (...times: (number | undefined)[]) => {
  const known = times.filter((time) => time !== undefined);
  return known.length > 0 ? Math.min(...known) : undefined;
};

export const sameIdentity = (
  left: GuideIdentity | undefined,
  right: GuideIdentity | undefined
) =>
  left !== undefined &&
  right !== undefined &&
  left.appID === right.appID &&
  left.scope === right.scope &&
  left.userKey === right.userKey;
const encodeIdentity = ({ appID, scope, userKey }: GuideIdentity) =>
  encodeURIComponent(JSON.stringify([appID, scope, userKey]));
const stateKey = (owner: GuideIdentity, guideID: string) =>
  `guide_state_v2|${encodeIdentity(owner)}|${encodeURIComponent(guideID)}`;

/** Values that belong to one application, kept until the visitor is forgotten. */
export const createGuideStorage = (appID: string) => {
  const keyOf = (name: string) => `_lr_misc_${appID}_${name}`;
  return {
    read: (name: string) =>
      readStorage("localStorage", keyOf(name)) ?? undefined,
    write: (name: string, value: string) =>
      writeStorage("localStorage", keyOf(name), value),
  };
};
export type GuideStorage = ReturnType<typeof createGuideStorage>;

const readTransfer = (text: string | undefined) => {
  if (text === undefined) {
    return;
  }
  const parsed = guarded((): Item => JSON.parse(text));
  if (isItems(parsed) && isText(parsed.transferredTo)) {
    const { lastTransferredStateChangedAt: time, transferredTo } = parsed;
    if (time === undefined || isTime(time)) {
      return { time: isNumeric(time) ? time : undefined, transferredTo };
    }
  }
  // Older versions stored only the identity.
  return { time: undefined, transferredTo: text };
};

/** How far each guide got, for one user. The server hears about every change. */
export const createGuideStates = (
  storage: GuideStorage,
  sink: Sink,
  initial: GuideIdentity
) => {
  let identity = initial;
  let states = new Map<string, GuideState>();
  const readStored = (owner: GuideIdentity, guideID: string) => {
    const text = storage.read(stateKey(owner, guideID));
    return text
      ? readState(
          guarded((): Item => JSON.parse(text)),
          guideID
        )
      : undefined;
  };
  const readAll = (owner: GuideIdentity, guideIDs: readonly string[]) => {
    const known = sameIdentity(owner, identity) ? states : undefined;
    return new Map(
      guideIDs.flatMap((guideID) => {
        const state = known?.get(guideID) ?? readStored(owner, guideID);
        return state ? [[guideID, state] as const] : [];
      })
    );
  };
  const report = (state: GuideState) => {
    sink.add("guide.GuideStateChanged", () => ({
      completedAt: state.completedAt ?? 0,
      currentActionID: state.currentActionID ?? "",
      currentActionPosition: state.currentActionPosition ?? 0,
      currentStepID: state.currentStepID ?? "",
      dismissedAt: state.dismissedAt ?? 0,
      firstSeenAt: state.firstSeenAt ?? 0,
      guideID: state.guideID,
      hasAnswers: state.hasAnswers === true,
      lastShownAt: state.lastShownAt ?? 0,
      mutationID: state.mutationID,
      stateChangedAt: state.stateChangedAt,
      status: state.status.toUpperCase(),
      submissionID: state.submissionID ?? "",
      version: state.version,
    }));
  };
  const save = (state: GuideState, isReported: boolean) => {
    states.set(state.guideID, state);
    const isWritten = storage.write(
      stateKey(identity, state.guideID),
      JSON.stringify(state)
    );
    if (isReported) {
      report(state);
    }
    return isWritten;
  };

  /** Read the timestamps and position that versions before this format stored. */
  const readLegacy = (guideID: string, knownSteps: KnownSteps) => {
    const text = storage.read(`guide_${guideID}`);
    const time = (name: string) => {
      const stored = storage.read(`guide_${guideID}_${name}`);
      const value = Number(stored);
      return stored && isTime(value) ? value : undefined;
    };
    const completedAt = time("completed_at");
    const dismissedAt = time("dismissed_at");
    const firstSeenAt = time("first_seen_at");
    const lastShownAt = time("shown_at");
    const times = [completedAt, dismissedAt, firstSeenAt, lastShownAt];
    if (!text && times.every((value) => value === undefined)) {
      return;
    }
    const isDismissed =
      dismissedAt !== undefined &&
      (completedAt === undefined || dismissedAt > completedAt);
    const outcome = isDismissed ? "dismissed" : "completed";
    let status: GuideStatus = "not_started";
    let currentStepID: string | undefined;
    if (text === "done") {
      status = outcome;
    } else if (text?.startsWith("in progress:")) {
      currentStepID = text.slice("in progress:".length) || undefined;
      status = currentStepID === undefined ? "ended" : "in_progress";
    } else if (text) {
      currentStepID = text;
      status = text.startsWith("in progress") ? "ended" : "not_started";
    } else if (completedAt !== undefined || dismissedAt !== undefined) {
      status = outcome;
    }
    const steps = knownSteps.get(guideID);
    if (
      currentStepID !== undefined &&
      steps?.includes(currentStepID) === false
    ) {
      status = "ended";
    }
    return {
      completedAt,
      currentStepID,
      dismissedAt,
      firstSeenAt,
      guideID,
      lastShownAt,
      mutationID: randomId(),
      stateChangedAt: latest(...times) ?? 0,
      status,
      version: 1,
    } satisfies GuideState;
  };

  return {
    get: (guideID: string) => states.get(guideID),
    load(owner: GuideIdentity, guideIDs: readonly string[]) {
      identity = owner;
      states = new Map();
      states = readAll(owner, guideIDs);
    },
    /**
     * Give a user who signed in the progress from before. Later changes of the anonymous
     * visitor follow, as long as the same user is signed in.
     */
    merge(
      anonymous: GuideIdentity,
      identified: GuideIdentity,
      guideIDs: readonly string[]
    ) {
      const markKey = `guide_state_v2_transferred|${encodeIdentity(anonymous)}`;
      const mark = readTransfer(storage.read(markKey));
      const target = encodeIdentity(identified);
      const sources = readAll(anonymous, guideIDs);
      const own = readAll(identified, guideIDs);
      identity = identified;
      states = own;
      if (mark && mark.transferredTo !== target) {
        return;
      }
      const moved = [...sources.values()].filter(
        ({ stateChangedAt }) =>
          mark?.time === undefined || stateChangedAt > mark.time
      );
      let isComplete = true;
      for (const source of moved) {
        const existing = states.get(source.guideID);
        const winner =
          !existing || isNewer(source, existing) ? source : existing;
        const newest = Math.max(
          source.stateChangedAt,
          existing?.stateChangedAt ?? 0
        );
        const isSaved = save(
          {
            ...winner,
            completedAt: latest(source.completedAt, existing?.completedAt),
            dismissedAt: latest(source.dismissedAt, existing?.dismissedAt),
            firstSeenAt: earliest(source.firstSeenAt, existing?.firstSeenAt),
            lastShownAt: latest(source.lastShownAt, existing?.lastShownAt),
            mutationID: randomId(),
            stateChangedAt: Math.max(Date.now(), newest + 1),
          },
          true
        );
        isComplete &&= isSaved;
      }
      if (isComplete && (!mark || moved.length > 0)) {
        const time = latest(
          mark?.time,
          ...moved.map(({ stateChangedAt }) => stateChangedAt)
        );
        storage.write(
          markKey,
          JSON.stringify({
            lastTransferredStateChangedAt: time,
            transferredTo: target,
          })
        );
      }
    },
    /** Take over what earlier versions stored, once per application. */
    migrate(guideIDs: readonly string[], knownSteps: KnownSteps) {
      const markKey = `guide_state_v2_migrated|${encodeURIComponent(identity.appID)}`;
      if (storage.read(markKey) !== undefined) {
        return;
      }
      let isComplete = true;
      for (const guideID of guideIDs) {
        const known = states.get(guideID) ?? readStored(identity, guideID);
        if (known) {
          states.set(guideID, known);
          continue;
        }
        const legacy = readLegacy(guideID, knownSteps);
        const isSaved = !legacy || save(legacy, true);
        isComplete &&= isSaved;
      }
      if (isComplete) {
        storage.write(markKey, "1");
      }
    },
    /** Keep the newer of the local and the server's state, and report the local ones. */
    reconcile(received: readonly Item[], guideIDs: readonly string[]) {
      const remote = new Map<string, GuideState>();
      for (const value of received) {
        const state = readState(value);
        if (!state) {
          throw new Error("LogRocket: The server sent an invalid guide state.");
        }
        if (isNewer(state, remote.get(state.guideID))) {
          remote.set(state.guideID, state);
        }
      }
      states = readAll(identity, guideIDs);
      for (const guideID of guideIDs) {
        const local = states.get(guideID);
        const theirs = remote.get(guideID);
        if (local && isNewer(local, theirs)) {
          report(local);
        } else if (theirs && isNewer(theirs, local)) {
          save(theirs, false);
        }
      }
    },
    /** Change some fields. A field that is given as undefined is removed. */
    update(guideID: string, change: GuideChange) {
      const known = states.get(guideID);
      // SAFETY: A state holds only primitive values.
      const before = (known ?? {}) as Items;
      const after: Items = { ...before, ...change };
      const status = change.status ?? known?.status ?? "not_started";
      const isSame =
        known?.status === status &&
        progressFields.every(([name]) => before[name] === after[name]);
      if (isSame) {
        return;
      }
      const now = Date.now();
      const next = readState(
        {
          ...after,
          guideID,
          mutationID: randomId(),
          stateChangedAt: known ? Math.max(now, known.stateChangedAt + 1) : now,
          status,
          version: 1,
        },
        guideID
      );
      if (next) {
        save(next, true);
      }
    },
  };
};
export type GuideStates = ReturnType<typeof createGuideStates>;
