import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { Settings } from "./settings.js";
import { sendLast } from "./transport.js";
import type { Transport } from "./transport.js";

export interface PreparedEvent {
  /** The parameters in the address. */
  payload: Fields;
  properties: Fields;
  onAnswer?: ((answer: Fields) => void) | undefined;
}
const largest = 50;

/** Collects events and sends them together, when the account asks for it. */
export class Batches {
  #waiting: (Pick<PreparedEvent, "onAnswer"> & { command: Fields })[] = [];
  #cancel: (() => void) | undefined;
  readonly #settings: Settings;
  readonly #transport: Transport;
  readonly #signal: AbortSignal;
  readonly #onSent: () => void;
  constructor(
    settings: Settings,
    transport: Transport,
    signal: AbortSignal,
    onSent: () => void
  ) {
    this.#settings = settings;
    this.#transport = transport;
    this.#signal = signal;
    this.#onSent = onSent;
    window.addEventListener("pagehide", () => this.flush(true), { signal });
  }
  accepts(type: string, isWanted = this.#settings.is("useTrackEventBatching")) {
    return (
      isWanted && this.#settings.list("trackEventBatchTypes").includes(type)
    );
  }
  add({ onAnswer, payload, properties }: PreparedEvent) {
    const { ep: _ignored, ...rest } = payload;
    const command: Fields = { ...rest, ts: Date.now() };
    if (Object.keys(properties).length > 0) {
      command.ep = properties;
    }
    this.#waiting.push({ command, onAnswer });
    const size = Math.max(
      1,
      Math.min(this.#settings.number("trackEventBatchSize"), largest)
    );
    if (this.#waiting.length >= size) {
      this.flush();
      return;
    }
    this.#cancel ??= later(
      this.#signal,
      this.#settings.number("trackEventBatchDuration"),
      () => this.flush()
    );
  }
  /** Drop what waits. */
  forget() {
    this.#cancel?.();
    this.#cancel = undefined;
    this.#waiting = [];
  }
  flush(isLast = false) {
    this.#cancel?.();
    this.#cancel = undefined;
    const sent = this.#waiting;
    if (sent.length === 0) {
      return;
    }
    this.#waiting = [];
    const commands = sent.map(({ command }) => command);
    const address = `${this.#settings.api}/v2/command/batch`;
    const body = Object.fromEntries([
      ["sentAt", Date.now()],
      ["apiKey", commands[0]?.p],
      ["commands", commands],
    ]);
    if (isLast) {
      sendLast(address, body);
      return;
    }
    this.#transport.send(address, { body }, (answer) => {
      for (const { onAnswer } of sent) {
        onAnswer?.(answer);
      }
      this.#onSent();
    });
  }
}
