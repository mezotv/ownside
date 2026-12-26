/** Turn a plugin on or off for one tracker, and count what it sent. */
export class TrackerSwitch {
  readonly #isActive: () => boolean;
  enabled = true;
  requests = 0;

  constructor(isActive: () => boolean) {
    this.#isActive = isActive;
  }

  enable() {
    this.enabled = true;
  }
  disable() {
    this.enabled = false;
  }
  isEnabled() {
    return this.#isActive() && this.enabled;
  }
}
