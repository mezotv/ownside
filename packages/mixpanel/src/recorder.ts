import type { Fields } from "@ownside/core/values";

import { createStore } from "./database.js";
import {
  ReplayRecording,
  isExpired,
  readState,
  replayIdOf,
} from "./recording.js";
import type { RecordingHost, RecordingState } from "./recording.js";
import { replayDatabase } from "./replay-queue.js";

const registryOf = () =>
  createStore({ ...replayDatabase, store: "mixpanelRecordingRegistry" });
/** The token tells later pages which project the recording belongs to. */
const save = (state: RecordingState, token: string): Fields => ({
  ...state,
  token,
});

/** New recordings wait for this, so that a new grant cannot find or lose anything. */
let forgetting: Promise<void> | undefined;

/** Whether this tab can continue a recording, or an ended one still has to be sent. */
export const hasEarlierRecording = async (tabId: string | null) => {
  await forgetting;
  const registry = registryOf();
  try {
    const stored = await registry.all();
    return stored.some((entry) => {
      const state = readState(entry);
      return !state || state.tabId === tabId || isExpired(state);
    });
  } finally {
    await registry.close();
  }
};

const deleteRecordings = async (token: string, tabId: string | null) => {
  const registry = createStore({
    ...replayDatabase,
    create: false,
    store: "mixpanelRecordingRegistry",
  });
  const events = createStore({
    ...replayDatabase,
    create: false,
    store: "mixpanelRecordingEvents",
  });
  try {
    const forgotten = new Set<string>();
    await events.removeWhere((key) => {
      const replayId = replayIdOf(key, token);
      if (replayId) {
        forgotten.add(replayId);
      }
      return replayId !== undefined;
    });
    // Entries of closed tabs can lack the token, and their events name the owner.
    await registry.removeWhere(
      (key, entry) =>
        key === tabId ||
        entry.token === token ||
        forgotten.has(readState(entry)?.replayId ?? "")
    );
    await Promise.all([registry.close(), events.close()]);
  } catch {
    // Without a database there is nothing to delete.
  }
};

/** Delete every unsent recording of a project, also those of closed tabs. */
export const forgetRecordings = async (
  token: string,
  tabId: string | null,
  stopped?: Promise<void>
) => {
  const earlier = forgetting;
  const work = (async () => {
    // What is stored goes also when stopping fails.
    await Promise.allSettled([earlier, stopped]);
    await deleteRecordings(token, tabId);
  })();
  forgetting = work;
  await work;
  if (forgetting === work) {
    forgetting = undefined;
  }
};

/** Keep one recording per tab and continue it on the next page. */
export class Recorder {
  readonly #host: RecordingHost;
  readonly #lifetime = new AbortController();
  readonly #registry = registryOf();
  #current: ReplayRecording | undefined;
  #isStopping = false;
  #saving: Promise<void> = Promise.resolve();
  #stops = 0;

  constructor(host: RecordingHost) {
    this.#host = host;
    this.#finishExpired();
  }

  get replayId() {
    return this.#current?.isRunning ? this.#current.state.replayId : null;
  }
  isRecording() {
    return this.#current?.isRunning ?? false;
  }

  #save(state: RecordingState) {
    const { tabId } = state;
    if (!this.#host.consent.canPersist || !tabId) {
      return;
    }
    const entry = save(state, this.#host.config.token);
    this.#saving = this.#guard(() => this.#registry.set(tabId, entry));
  }
  async #guard(work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      this.#host.report(`IndexedDB error: ${String(error)}`);
    }
  }
  /** Send what recordings on closed pages left in storage. */
  #finishExpired() {
    if (!this.#host.consent.canPersist) {
      return;
    }
    return this.#guard(async () => {
      await forgetting;
      const stored = await this.#registry.all();
      const states = stored.flatMap((entry) => readState(entry) ?? []);
      await Promise.all(
        states.filter(isExpired).map(async (state) => {
          const recording = this.#create(state);
          const isFinished = await recording.finish();
          if (isFinished && state.tabId) {
            await this.#registry.remove(state.tabId);
          }
        })
      );
    });
  }

  #create(earlier?: RecordingState) {
    const recording: ReplayRecording = new ReplayRecording(
      this.#host,
      {
        onBatch: () => this.#save(recording.state),
        onEnd: () => this.#restart(),
      },
      this.#lifetime.signal,
      earlier
    );
    return recording;
  }
  #start(isHeld: boolean, earlier?: RecordingState) {
    if (this.#current?.isRunning) {
      return;
    }
    this.#current = this.#create(earlier);
    this.#current.start(isHeld);
    this.#save(this.#current.state);
  }
  /** End this recording. The next one starts with the next interaction. */
  #restart() {
    this.stopRecording();
    this.#start(true);
  }

  async stopRecording(rest: "forget" | "send" = "send") {
    this.#stops += 1;
    this.#isStopping = true;
    const current = this.#current;
    const forgottenTab = rest === "forget" ? this.#host.tabId() : null;
    this.#current = undefined;
    await current?.stop(rest);
    if (forgottenTab) {
      await this.#saving;
      await this.#guard(async () => {
        await this.#registry.remove(forgottenTab);
        await this.#registry.close();
      });
    }
    const tabId = this.#host.tabId();
    if (this.#host.consent.canPersist && tabId) {
      await this.#saving;
      await this.#guard(async () => {
        const stored = await this.#registry.get(tabId);
        const state = stored && readState(stored);
        if (
          this.#host.consent.canPersist &&
          state?.replayId === current?.state.replayId &&
          state
        ) {
          const { token } = this.#host.config;
          await this.#registry.set(
            tabId,
            save({ ...state, maxExpires: 0 }, token)
          );
        }
      });
    }
    this.#isStopping = false;
  }
  /** Stop, but keep the replay ID so that recording can continue. */
  async pauseRecording() {
    await this.#current?.stop();
  }
  /** Continue a paused recording, or one from the previous page of this tab. */
  async resumeRecording(startNew = false) {
    if (this.#current && !this.#current.isRunning) {
      this.#current.start();
      return;
    }
    const stops = this.#stops;
    await forgetting;
    const tabId = this.#host.tabId();
    let earlier: RecordingState | undefined;
    if (this.#host.consent.canPersist && tabId) {
      await this.#guard(async () => {
        const stored = await this.#registry.get(tabId);
        const state = stored && readState(stored);
        earlier = state && !isExpired(state) ? state : undefined;
      });
    }
    if (stops !== this.#stops) {
      return;
    }
    if (earlier && !this.#isStopping) {
      this.#start(false, earlier);
    } else if (startNew) {
      this.#start(false);
    }
  }
  /** Stop without sending anything. The next page can still continue the recording. */
  async dispose() {
    this.#stops += 1;
    const current = this.#current;
    this.#current = undefined;
    await current?.stop("keep");
    this.#lifetime.abort();
    await this.#registry.close();
  }
}
