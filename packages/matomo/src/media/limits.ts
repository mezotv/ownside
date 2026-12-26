const perMedia = new Map([
  ["finish", 50],
  ["pause", 25],
  ["play", 50],
  ["resume", 25],
  ["seek", 50],
]);
const perTracker = new Map([
  ["finish", 50],
  ["pause", 100],
  ["play", 50],
  ["resume", 100],
  ["seek", 100],
]);
const otherEvents = 25;
const longMedia = 900;

/** Media settings of one tracker, and the events it sent since the page view. */
export class TrackerMedia {
  readonly #isActive: () => boolean;
  #counts = new Map<string, Map<string, number>>();
  enableEvents = true;
  enableProgress = true;

  constructor(isActive: () => boolean) {
    this.#isActive = isActive;
  }

  disableTrackEvents() {
    this.enableEvents = false;
  }
  enableTrackEvents() {
    this.enableEvents = true;
  }
  isTrackEventsEnabled() {
    return this.#isActive() && this.enableEvents;
  }
  disableTrackProgress() {
    this.enableProgress = false;
  }
  enableTrackProgress() {
    this.enableProgress = true;
  }
  isTrackProgressEnabled() {
    return this.#isActive() && this.enableProgress;
  }

  resetCounts() {
    this.#counts = new Map();
  }

  isOverLimit(media: string, action: string, length: number) {
    let total = 0;
    for (const counts of this.#counts.values()) {
      total += counts.get(action) ?? 0;
    }
    if (total >= (perTracker.get(action) ?? otherEvents)) {
      return true;
    }
    const isLong =
      length > longMedia && (action === "pause" || action === "resume");
    const limit = (perMedia.get(action) ?? Infinity) * (isLong ? 2 : 1);
    return (this.#counts.get(media)?.get(action) ?? 0) > limit;
  }

  count(media: string, action: string) {
    const counts = this.#counts.get(media) ?? new Map<string, number>();
    counts.set(action, (counts.get(action) ?? 0) + 1);
    this.#counts.set(media, counts);
  }
}
