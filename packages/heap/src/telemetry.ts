import { isFields, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import { libraryDomain, sdkVersion } from "./page-facts.js";

const interval = 500;
const flatten = (value: Fields, prefix = ""): string[] =>
  Object.entries(value).flatMap(([key, member]) => {
    if (isFields(member) && Object.keys(member).length > 0) {
      return flatten(member, `${prefix}${key}.`);
    }
    return member === undefined || isFields(member)
      ? []
      : [
          `${encodeURIComponent(prefix + key)}=${encodeURIComponent(String(member))}`,
        ];
  });

/** Reports about the library itself. Heap uses them to find broken installations. */
export class Telemetry {
  readonly #engine: Engine;
  #isWaiting = false;
  constructor(engine: Engine) {
    this.#engine = engine;
  }
  record(name: string, value?: Value) {
    const { envId, isTelemetryOn, settings, signal } = this.#engine;
    if (!isTelemetryOn || this.#isWaiting || signal.aborted || !envId) {
      return;
    }
    this.#isWaiting = true;
    setTimeout(() => {
      this.#isWaiting = false;
    }, interval);
    const text = isFields(value) ? flatten(value).join("&") : value;
    const parts = ["type", "data", "cm", name];
    if (isPresent(text) && text !== "") {
      parts.push("val", String(text));
    }
    const server = settings.ingestServer ?? "https://c.us.heap-api.com";
    const base =
      server === "https://c.us.heap-api.com"
        ? "https://heapanalytics.com"
        : server;
    const details = parts.map((part) => `te=${encodeURIComponent(part)}`);
    const image = new Image(1, 1);
    image.crossOrigin = "anonymous";
    image.src = `${base}/api/telemetry?a=${envId}&${details.join("&")}&st=${Date.now()}&hv=${sdkVersion(this.#engine)}&ld=${libraryDomain(this.#engine)}`;
  }
  /** Report from one in `rate` pages. */
  sample(rate: number, name: string, value?: Value) {
    if (Math.random() * rate < 1) {
      this.record(name, value);
    }
  }
}
