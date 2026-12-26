import { DeadClickWatcher } from "./dead-clicks.js";
import type { Feature, Host } from "./host.js";
import type { Properties } from "./values.js";

const enabledKey = "$dead_clicks_enabled_server_side";

/** Report dead clicks when the page or the project asks for them. */
export class DeadClickCapture implements Feature {
  readonly #host: Host;
  #watcher: DeadClickWatcher | undefined;

  constructor(host: Host) {
    this.#host = host;
  }
  get #options() {
    const { capture_dead_clicks: given } = this.#host.config;
    if (given === true || given === false) {
      return given ? {} : undefined;
    }
    return given ?? (this.#host.persistence.get(enabledKey) ? {} : undefined);
  }
  start() {
    this.onOptions();
  }
  onSettings(settings: Properties | undefined) {
    if (settings && "captureDeadClicks" in settings) {
      this.#host.persistence.register({
        [enabledKey]: settings.captureDeadClicks,
      });
      this.onOptions();
    }
  }
  onOptions() {
    const options = this.#options;
    if (options) {
      this.#watcher ??= new DeadClickWatcher(this.#host, options);
    } else {
      this.dispose();
    }
  }
  discard() {
    this.#watcher?.discard();
  }
  dispose() {
    this.#watcher?.dispose();
    this.#watcher = undefined;
  }
}
