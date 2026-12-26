import type { Value } from "@ownside/core/values";

import type { EventEntry } from "./api-types.js";
import { describeValue } from "./describe.js";
import { kinds } from "./kinds.js";

const longest = 1000;
const levels = new Set([
  "_fs_debug",
  "assert",
  "debug",
  "error",
  "info",
  "log",
  "trace",
  "warn",
]);

/** Count the messages of a page view, so that a noisy page cannot fill the recording. */
export class Messages {
  /** The settings of the account can change these before the recording starts. */
  maximum: number;
  clean: (text: string) => string = String;
  readonly #record: (event: EventEntry) => void;
  #watch: ((enabled: boolean) => void) | undefined;
  #wanted: boolean | undefined;
  #count = 0;
  #full = false;

  constructor(maximum: number, record: (event: EventEntry) => void) {
    this.maximum = maximum;
    this.#record = record;
  }

  /** Record what the page writes to its console, or stop that. */
  watch(enabled: boolean) {
    this.#wanted = enabled;
    this.#watch?.(enabled);
  }

  /** The page can choose before anything is recorded. */
  onWatch(watch: (enabled: boolean) => void) {
    this.#watch = watch;
    if (this.#wanted !== undefined) {
      watch(this.#wanted);
    }
  }

  allows() {
    if (this.#full) {
      return false;
    }
    this.#full = this.#count === this.maximum;
    this.#count += 1;
    if (this.#full) {
      const text = `"[received more than ${this.maximum} messages]"`;
      this.#record({ Args: ["console", "warn", text], Kind: kinds.console });
    }
    return !this.#full;
  }

  describe(
    level: string,
    values: Value[],
    source = "console"
  ): EventEntry | undefined {
    if (!this.allows()) {
      return undefined;
    }
    const texts = [...(levels.has(level) ? [] : [level]), ...values].map(
      (value) => describeValue(value, longest)
    );
    const Args = [source, levels.has(level) ? level : "log", ...texts];
    return {
      Args,
      Kind: kinds.console,
      // The rules for addresses can arrive after the message.
      resolve: () => [
        source,
        Args[1],
        ...texts.map((text) => this.clean(text)),
      ],
    };
  }
}
