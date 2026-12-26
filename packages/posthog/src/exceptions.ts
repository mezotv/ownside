import { wrapMethod } from "@ownside/replay/patch";

import { dropReason } from "./exception-filters.js";
import { ExceptionSteps } from "./exception-steps.js";
import type { Feature, Host } from "./host.js";
import type { CaptureResult, ExceptionOptions } from "./options.js";
import { stored } from "./property-names.js";
import { describeThrown } from "./thrown.js";
import type { ExceptionItem, ExceptionProperties, Thrown } from "./thrown.js";
import { TokenBuckets } from "./token-buckets.js";
import { isMissing, isRecord, isText, recordOf } from "./values.js";
import type { Properties } from "./values.js";

const rulesKey = "$error_tracking_suppression_rules";
const extensionsKey = "$error_tracking_capture_extension_exceptions";
const mostWaiting = 100;
type Kind = Exclude<keyof ExceptionOptions, never>;

interface Prepared {
  exception: ExceptionProperties;
  properties: Properties;
  lastStep: Properties | undefined;
  time: Date;
}
interface Waiting extends Prepared {
  kind: Kind;
}
interface ReleaseWindow extends Window {
  /** Set by PostHog's build tools. */
  _posthogReleaseId?: string;
}

/** Report errors, with the steps that led to them. */
export class Exceptions implements Feature {
  readonly #host: Host;
  readonly #steps: ExceptionSteps;
  readonly #buckets: TokenBuckets;
  readonly #stops = new Map<Kind, () => void>();
  #waiting: Waiting[] = [];
  #serverSide: boolean | undefined;

  constructor(host: Host) {
    this.#host = host;
    this.#steps = new ExceptionSteps(
      () => host.config.error_tracking.exception_steps
    );
    const { error_tracking: options } = host.config;
    this.#buckets = new TokenBuckets({
      interval: 10_000,
      refill:
        options.exceptionRateLimiterRefillRate ??
        options.__exceptionRateLimiterRefillRate ??
        1,
      size:
        options.exceptionRateLimiterBucketSize ??
        options.__exceptionRateLimiterBucketSize ??
        10,
    });
  }

  get #chosen(): ExceptionOptions {
    const { capture_exceptions: given } = this.#host.config;
    if (given && given !== true) {
      return given;
    }
    const on = given ?? this.#serverSide !== false;
    return on
      ? { capture_unhandled_errors: true, capture_unhandled_rejections: true }
      : {};
  }
  /** Neither the page nor the project has decided yet. */
  get #undecided() {
    return (
      this.#host.config.capture_exceptions === undefined &&
      this.#serverSide === undefined
    );
  }
  start() {
    if (this.#undecided && this.#host.config.advanced_disable_flags) {
      this.#serverSide = this.#remembered;
    }
    this.#update();
  }
  get #remembered() {
    return Boolean(this.#host.persistence.get(stored.exceptionsEnabled));
  }
  onSettings(settings: Properties | undefined) {
    const { persistence } = this.#host;
    if (settings && "autocaptureExceptions" in settings) {
      this.#serverSide = Boolean(settings.autocaptureExceptions);
      persistence.register({ [stored.exceptionsEnabled]: this.#serverSide });
    } else {
      this.#serverSide ??= this.#remembered;
    }
    if (settings && "errorTracking" in settings) {
      const { captureExtensionExceptions: extensions, suppressionRules } =
        recordOf(settings.errorTracking);
      persistence.register({
        [extensionsKey]: extensions,
        [rulesKey]: suppressionRules ?? [],
      });
    }
    this.#update();
  }
  onOptions() {
    // Waiting errors were described under the earlier options.
    this.discard();
    this.#steps.trim();
    this.#update();
  }

  #update() {
    const chosen = this.#chosen;
    this.#toggle("capture_unhandled_errors", chosen, () =>
      this.#listen("error", (event) => {
        this.#report(event, "capture_unhandled_errors");
      })
    );
    this.#toggle("capture_unhandled_rejections", chosen, () =>
      this.#listen("unhandledrejection", (event) => {
        this.#report(event, "capture_unhandled_rejections");
      })
    );
    this.#toggle("capture_console_errors", chosen, () => this.#watchConsole());
    if (this.#undecided) {
      return;
    }
    for (const { kind, ...prepared } of this.#waiting.splice(0)) {
      if (chosen[kind]) {
        this.#deliver(prepared);
      }
    }
  }
  #toggle(kind: Kind, chosen: ExceptionOptions, start: () => () => void) {
    if (!chosen[kind]) {
      this.#stops.get(kind)?.();
      this.#stops.delete(kind);
    } else if (!this.#stops.has(kind)) {
      this.#stops.set(kind, start());
    }
  }
  #listen<Name extends "error" | "unhandledrejection">(
    name: Name,
    listener: (event: WindowEventMap[Name]) => void
  ) {
    const lifetime = new AbortController();
    window.addEventListener(name, listener, {
      signal: AbortSignal.any([this.#host.signal, lifetime.signal]),
    });
    return () => lifetime.abort();
  }
  #watchConsole() {
    return wrapMethod(console, "error", (original) => {
      const replacement = (...values: Parameters<typeof original>) => {
        this.#reportConsole(values);
        original(...values);
      };
      return replacement;
    });
  }
  #reportConsole(values: Thrown[]) {
    const [first] = values;
    // This package's own messages must not report themselves.
    if (values.length > 1 && first === "[PostHog]") {
      return;
    }
    const error = values.find((value) => value instanceof Error);
    this.#report(
      error ?? (values.length === 1 ? first : values.join(" ")),
      "capture_console_errors",
      new Error("PostHog syntheticException")
    );
  }
  #report(thrown: Thrown, kind: Kind, reported?: Error) {
    const { capturing } = this.#host;
    if (!capturing) {
      this.discard();
      return;
    }
    const isConsole = reported !== undefined;
    const exception = describeThrown(
      thrown,
      isConsole
        ? { handled: true, reported, skip: 3, type: "onconsole" }
        : { handled: false }
    );
    if (!this.#undecided) {
      this.#deliver({ exception });
    } else if (this.#waiting.length < mostWaiting) {
      this.#waiting.push({ ...this.#prepare(exception), kind });
    }
  }
  /** Describe the page as it was when the error happened. */
  #prepare(exception: ExceptionProperties): Prepared {
    const given = this.#complete(exception);
    const steps = given.$exception_steps;
    const time = new Date();
    return {
      exception,
      lastStep: Array.isArray(steps) ? recordOf(steps.at(-1)) : undefined,
      properties: this.#host.describeEvent("$exception", given),
      time,
    };
  }
  #deliver(prepared: Partial<Prepared> & Pick<Prepared, "exception">) {
    const { exception, lastStep, properties, time } = prepared;
    const type = exception.$exception_list[0]?.type ?? "Exception";
    if (!this.#buckets.spend(type)) {
      this.#host.log.info(`"${type}" was not reported because of its rate.`);
      return;
    }
    this.#send(
      exception,
      properties && time ? { lastStep, properties, time } : undefined
    );
  }

  /** Report an error that another feature noticed, if the page allows automatic reports. */
  captureAutomatic(exception: ExceptionProperties) {
    if (Object.values(this.#chosen).some(Boolean)) {
      this.#deliver({ exception });
    }
  }
  /** Report one error that the page caught. */
  capture(thrown: Thrown, properties?: Properties) {
    const reported = new Error("PostHog syntheticException");
    const exception = describeThrown(thrown, { handled: true, reported });
    return this.#send({ ...exception, ...properties });
  }
  /** Send an error that another tool described. */
  send(exception: ExceptionProperties) {
    return this.#send(exception);
  }
  addStep(message: string, properties?: Properties) {
    if (
      this.#steps.enabled &&
      !this.#steps.add(isText(message) ? message : "", properties)
    ) {
      this.#host.log.warn("An exception step needs a message.");
    }
  }
  #send(
    exception: Properties & { $exception_list: ExceptionItem[] },
    prepared?: Omit<Prepared, "exception">
  ): CaptureResult | undefined {
    const { config, log, persistence } = this.#host;
    const reason = dropReason(exception.$exception_list, {
      extensions:
        config.error_tracking.captureExtensionExceptions ??
        Boolean(persistence.get(extensionsKey)),
      rules: persistence.get(rulesKey),
    });
    if (reason) {
      this.addStep(`Exception dropped: ${reason}`);
      log.info(`An error was not reported because it ${reason}.`);
      return;
    }
    const sent = this.#host.capture(
      "$exception",
      prepared ? exception : this.#complete(exception),
      {
        _batchKey: "exceptionEvent",
        _noTruncate: true,
        ...(prepared ? { timestamp: prepared.time } : undefined),
      },
      prepared && { prepared: prepared.properties }
    );
    if (sent && !prepared) {
      this.#steps.clear();
    } else if (sent && prepared?.lastStep) {
      this.#steps.clear(prepared.lastStep);
    }
    return sent;
  }

  #complete(exception: Properties): Properties {
    const steps =
      this.#steps.enabled && isMissing(exception.$exception_steps)
        ? this.#steps.values
        : [];
    return {
      ...exception,
      ...(steps.length > 0 ? { $exception_steps: steps } : undefined),
      ...this.#release(exception),
    };
  }
  /** Name the release that failed, unless the page's events already do. */
  #release(
    exception: Properties,
    page: ReleaseWindow = window
  ): Properties | undefined {
    const { config, persistence, sessionStore } = this.#host;
    const has = (name: string) =>
      [exception[name], sessionStore.get(name), persistence.get(name)].some(
        (value) => !isMissing(value)
      );
    const names =
      has("$app_namespace") && (has("$app_version") || has("$app_build"));
    if (has("$release_id") || names) {
      return;
    }
    const { release = {} } = config.error_tracking;
    if (isRecord(release)) {
      const [id, name, version, build] = [
        release.id,
        release.name,
        release.version,
        release.build,
      ].map((value) => value?.trim() || undefined);
      const isNamed = [release.name, release.version, release.build].some(
        (value) => value !== undefined
      );
      if (id && !isNamed) {
        return { $release_id: id };
      }
      if (release.id === undefined && name && version) {
        return {
          $app_namespace: name,
          $app_version: version,
          ...(build ? { $app_build: build } : undefined),
        };
      }
    }
    const { _posthogReleaseId: built } = page;
    return built ? { $release_id: built } : undefined;
  }

  onReset() {
    this.discard();
  }
  discard() {
    this.#waiting = [];
  }
  dispose() {
    this.discard();
    for (const stop of this.#stops.values()) {
      stop();
    }
    this.#stops.clear();
  }
}
