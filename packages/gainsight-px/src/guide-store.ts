import { fieldsOf, parseFields } from "@ownside/core/values";

import type { Cookies } from "./cookies.js";
import type { Settings } from "./settings.js";

const reportedKey = "apt.engagementExecutionTracking";
const lifetime = 86_400_000;
const visitKeys = [
  "apt.prevStepMap",
  "apt.stepId",
  "aptGuideSelectedLanguage",
  "aptCurrentGuideUrl",
  "apt.engagementSessionId",
];

/** Where a guide remembers its place: this tab, or cookies for all subdomains. */
export class GuideStore {
  readonly #cookies: Cookies;
  readonly #settings: Settings;
  readonly #signal: AbortSignal;
  constructor(settings: Settings, cookies: Cookies, signal: AbortSignal) {
    this.#signal = signal;
    this.#cookies = cookies;
    this.#settings = settings;
  }
  get #isShared() {
    return this.#settings.is("crossSubDomainGuide");
  }
  get(name: string) {
    return this.#isShared
      ? this.#cookies.get(name)
      : (window.sessionStorage.getItem(name) ?? undefined);
  }
  set(name: string, value: string) {
    if (this.#signal.aborted || !this.#settings.is("enableTag")) {
      return;
    }
    if (this.#isShared) {
      this.#cookies.set(name, value, lifetime);
    } else {
      window.sessionStorage.setItem(name, value);
    }
  }
  remove(name: string) {
    if (this.#isShared) {
      this.#cookies.remove(name);
    } else {
      window.sessionStorage.removeItem(name);
    }
  }
  /** Clear what belongs to one visit when a new one starts. */
  forgetVisit() {
    if (this.#settings.is("crossProductEngagement")) {
      return;
    }
    for (const key of visitKeys) {
      this.remove(key);
    }
    window.sessionStorage.removeItem("aptMapperDockingPosition");
  }
  #reported() {
    return parseFields(this.get(reportedKey)) ?? {};
  }
  isReported(execution: string, name: string) {
    return Boolean(fieldsOf(this.#reported()[execution])[name]);
  }
  report(execution: string, name: string) {
    const all = this.#reported();
    const known = fieldsOf(all[execution]);
    this.set(
      reportedKey,
      JSON.stringify({ ...all, [execution]: { ...known, [name]: true } })
    );
  }
}
