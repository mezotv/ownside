import type { Value } from "@ownside/core/values";

export type LogMessage = Value | Error;
/** Receives the messages of the SDK. Pass your own to send them elsewhere. */
export interface Logger {
  debug: (...messages: LogMessage[]) => void;
  disable: () => void;
  enable: (level?: number) => void;
  error: (...messages: LogMessage[]) => void;
  log: (...messages: LogMessage[]) => void;
  warn: (...messages: LogMessage[]) => void;
}

export const LogLevel = Object.freeze({
  0: "None",
  1: "Error",
  2: "Warn",
  3: "Verbose",
  4: "Debug",
  Debug: 4,
  Error: 1,
  None: 0,
  Verbose: 3,
  Warn: 2,
});

const format = (label: string, messages: LogMessage[]) =>
  `Amplitude Logger [${label}]: ${messages.map(String).join(" ")}`;

export class ConsoleLogger implements Logger {
  #level: number = LogLevel.None;
  disable() {
    this.#level = LogLevel.None;
  }
  enable(level: number = LogLevel.Warn) {
    this.#level = level;
  }
  error(...messages: LogMessage[]) {
    if (this.#level >= LogLevel.Error) {
      console.error(format("Error", messages));
    }
  }
  warn(...messages: LogMessage[]) {
    if (this.#level >= LogLevel.Warn) {
      console.warn(format("Warn", messages));
    }
  }
  log(...messages: LogMessage[]) {
    if (this.#level >= LogLevel.Verbose) {
      console.log(format("Log", messages));
    }
  }
  debug(...messages: LogMessage[]) {
    if (this.#level >= LogLevel.Debug) {
      console.log(format("Debug", messages));
    }
  }
}
