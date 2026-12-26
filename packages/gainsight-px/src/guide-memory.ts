import type { Fields } from "@ownside/core/values";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";

import type { GuideStore } from "./guide-store.js";

const stepKey = "apt.stepId";
const guideKey = "apt.guideId";
const startKey = "aptCurrentGuideUrl";
const visitorKey = "apt.localCache";
const previousKey = "apt.prevStepMap";
const branchKey = "apt.prevStepMapBranching";
/** What moves along when a guide goes on in another tab. */
export const movableKeys = [
  stepKey,
  previousKey,
  guideKey,
  startKey,
  visitorKey,
  "apt.engagementExecutionTracking",
];

export interface PreviousStep {
  address: string;
  id: string;
}

/** What a guide remembers, so that it can go back or go on in another page. */
export class GuideMemory {
  readonly #store: GuideStore;
  constructor(store: GuideStore) {
    this.#store = store;
  }
  #map(key: string) {
    return parseFields(this.#store.get(key)) ?? {};
  }
  #add(key: string, step: string, previous: string) {
    const place = Object.fromEntries([
      ["id", previous],
      ["url", window.location.href],
    ]);
    this.#store.set(key, JSON.stringify({ ...this.#map(key), [step]: place }));
  }
  /** Remember which step came before one that a branch led to. */
  noteBranch(step: string, previous: string) {
    this.#add(previousKey, step, previous);
    this.#add(branchKey, step, previous);
  }
  previousOf(step: string): PreviousStep | undefined {
    const { id, url } = fieldsOf(this.#map(previousKey)[step]);
    return id ? { address: String(url), id: String(id) } : undefined;
  }
  branchBefore(step: string) {
    return textOf(fieldsOf(this.#map(branchKey)[step]).id);
  }
  forgetBranch(step: string) {
    const rest = Object.entries(this.#map(branchKey)).filter(
      ([name]) => name !== step
    );
    this.#store.set(branchKey, JSON.stringify(Object.fromEntries(rest)));
  }
  /** Leave word for the page where the next step shows. */
  keepPlace(
    step: string,
    next: string,
    guide: string,
    visitor: Fields | undefined
  ) {
    this.#add(previousKey, next, step);
    this.#store.set(stepKey, next);
    this.#store.set(guideKey, guide);
    if (visitor && !this.#store.get(visitorKey)) {
      this.#store.set(visitorKey, JSON.stringify(visitor));
    }
  }
  /** The visitor who began a guide in another product. */
  get visitor() {
    return parseFields(this.#store.get(visitorKey));
  }
  get start() {
    return this.#store.get(startKey);
  }
  set start(address: string | undefined) {
    this.#store.set(startKey, address ?? "");
  }
  get step() {
    return this.#store.get(stepKey);
  }
  set step(id: string | undefined) {
    this.#store.set(stepKey, id ?? "");
  }
  forgetPlace() {
    this.#store.remove(stepKey);
    this.#store.remove(guideKey);
  }
  forget() {
    this.forgetPlace();
    for (const key of [startKey, visitorKey, previousKey, branchKey]) {
      this.#store.remove(key);
    }
  }
}
/** Let another tab take over the guide. */
export const handOverGuide = () => {
  for (const key of movableKeys) {
    const value = window.sessionStorage.getItem(key);
    if (value !== null) {
      window.localStorage.setItem(key, value);
    }
  }
};
