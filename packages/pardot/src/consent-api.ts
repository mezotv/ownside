import { consentGate, pendingWork } from "@ownside/core/client";

import type { BannerChoice } from "./banner.js";
import { forgetAccount } from "./page.js";
import { Tracker } from "./tracker.js";
import type { TrackerHooks, TrackerSettings } from "./tracker.js";

/** Owns the current tracker and rebuilds it when consent returns. */
export class ConsentApi {
  tracker: Tracker | undefined;
  readonly gate: ReturnType<typeof consentGate>;
  private readonly work = pendingWork();
  private readonly hooks: TrackerHooks;
  private readonly edits = new Map<string, Parameters<Tracker["set"]>[1]>();
  private readonly accounts = new Set<number>();
  private refused = false;
  private settings: TrackerSettings | undefined;
  private signal = AbortSignal.abort();
  constructor(hooks: TrackerHooks) {
    this.hooks = hooks;
    this.gate = consentGate((signal) => {
      this.signal = signal;
      this.start();
    });
  }
  create(settings: TrackerSettings) {
    this.settings = settings;
    this.accounts.add(settings.accountId);
    this.edits.clear();
    if (this.gate.active) {
      this.start();
    } else if (this.refused) {
      this.forget();
    }
  }
  set(name: string, value: Parameters<Tracker["set"]>[1]) {
    if (this.settings) {
      this.edits.set(name, value);
      this.tracker?.set(name, value);
    }
  }
  consent(granted: boolean) {
    this.refused = !granted;
    if (!granted) {
      this.forget();
      this.tracker = undefined;
    }
    this.gate.consent(granted);
  }
  /** Delete the cookies of every created account, also those of earlier visits. */
  private forget() {
    for (const accountId of this.accounts) {
      forgetAccount(accountId);
    }
  }
  setOptIn(choice: boolean) {
    this.tracker?.setOptIn(choice);
  }
  hideConsentBanner(choice: BannerChoice) {
    this.tracker?.hideConsentBanner(choice);
  }
  flush() {
    return this.work.settled();
  }
  dispose() {
    this.gate.dispose();
    this.tracker = undefined;
  }
  private start() {
    if (!this.settings) {
      return;
    }
    this.tracker = new Tracker(
      this.settings,
      this.hooks,
      this.signal,
      this.work.track
    );
    for (const [name, value] of this.edits) {
      this.tracker.set(name, value);
    }
  }
}
