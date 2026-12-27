import { libraryVersion } from "./config.js";
import type { FlagCache } from "./flag-cache.js";
import { readFlags } from "./flag-records.js";
import { timeFlagRequest } from "./flag-timing.js";
import type { Host } from "./host.js";
import type { MetricDetails } from "./metrics.js";
import type { RequestReply } from "./options.js";
import { stored } from "./property-names.js";
import { errorName } from "./requests.js";
import {
  isBlank,
  isEmpty,
  isText,
  recordOf,
  textOf,
  textsOf,
} from "./values.js";
import type { Properties } from "./values.js";

const debounce = 5;
const retryWait = 500;
/** Networks that never answer are left alone after this many failures. */
const failureLimit = 3;

export type LoadStatus = "cancelled" | "error" | "loaded" | "skipped";
interface Hooks {
  beforeFlags: () => Promise<void>[];
  initialProperties: () => Properties;
  measure: (name: string, value: number, details: MetricDetails) => void;
  disabled: () => boolean;
  /** A request is about to be scheduled. */
  onReloading: () => void;
  onReply: (failed: boolean) => void;
  isNotifying: () => boolean;
}

const nonBlank = (values: readonly string[]) =>
  values.filter((value) => isText(value) && !isBlank(value));
const library = { $lib: "web", $lib_version: libraryVersion };

/** Request evaluations. Calls that follow each other closely share one request. */
export class FlagLoader {
  readonly #host: Host;
  readonly #cache: FlagCache;
  readonly #hooks: Hooks;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #again = false;
  #generation = 0;
  #failures = 0;
  #waiting = new Set<(status: LoadStatus) => void>();
  #current = new Set<(status: LoadStatus) => void>();
  loading = false;
  paused = false;
  /** Whether a request has succeeded since the page loaded. */
  fresh = false;
  previousId: string | undefined;

  constructor(host: Host, cache: FlagCache, hooks: Hooks) {
    this.#host = host;
    this.#cache = cache;
    this.#hooks = hooks;
    window.addEventListener(
      "online",
      () => {
        const stopped = this.#gaveUp;
        this.#failures = 0;
        if (stopped) {
          this.reload();
        }
      },
      { signal: host.signal }
    );
  }
  get #gaveUp() {
    return this.#failures >= failureLimit && navigator.onLine;
  }
  get pending() {
    return this.loading || this.#timer !== undefined;
  }
  get #blocked() {
    return (
      this.paused ||
      this.#host.config.advanced_disable_feature_flags === true ||
      this.#gaveUp
    );
  }

  reload() {
    if (this.#blocked) {
      return;
    }
    if (this.#hooks.isNotifying()) {
      this.#host.log.warn(
        "reloadFeatureFlags() inside onFeatureFlags can cause a request loop."
      );
    }
    this.#again ||= this.loading;
    if (this.#timer === undefined) {
      this.#timer = setTimeout(() => this.#start(), debounce);
      this.#hooks.onReloading();
    }
  }
  /** Reload and wait for the result. */
  async reloadAndWait() {
    if (this.#blocked || this.#hooks.disabled() || this.#host.signal.aborted) {
      return "skipped";
    }
    const { promise, resolve } = Promise.withResolvers<LoadStatus>();
    this.#waiting.add(resolve);
    this.reload();
    return await promise;
  }
  static #settle(
    waiting: Set<(status: LoadStatus) => void>,
    status: LoadStatus
  ) {
    for (const resolve of waiting) {
      resolve(status);
    }
    waiting.clear();
  }

  get selection() {
    const { config } = this.#host;
    const contexts = nonBlank(config.evaluation_contexts ?? []);
    return {
      ...(contexts.length > 0 && { evaluation_contexts: contexts }),
      ...(config.flag_keys && { flag_keys: nonBlank(config.flag_keys) }),
    };
  }
  #body(): Properties {
    const host = this.#host;
    const device = host.persistence.text(stored.deviceId);
    return {
      $anon_distinct_id: this.previousId,
      distinct_id: host.distinctId,
      group_properties: this.#cache.get(stored.groupProperties),
      groups: host.groups,
      person_properties: {
        ...this.#hooks.initialProperties(),
        ...recordOf(this.#cache.get(stored.personProperties)),
        ...library,
      },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      token: host.config.token,
      ...(device !== undefined && { $device_id: device }),
      ...(host.config.advanced_disable_feature_flags && {
        disable_flags: true,
      }),
      ...this.selection,
    };
  }
  request(
    path: string,
    data: Properties,
    onReply: (reply: RequestReply) => void
  ) {
    const host = this.#host;
    const url = host.router.url("flags", path);
    const timing = host.config.metrics?.flags
      ? timeFlagRequest(url, this.#hooks.measure)
      : undefined;
    host.send({
      callback: (reply) => {
        timing?.finish(reply);
        onReply(reply);
      },
      callbackOnDrop: true,
      compression: host.config.disable_compression ? undefined : "best",
      data,
      fallback: "base64",
      method: "POST",
      stamp: "body",
      timeout: host.config.feature_flag_request_timeout_ms,
      url,
      ...(timing && { onStart: timing.onSend }),
    });
  }

  // Every reload, including identify(), must give feature listeners a chance
  // to attach. An unavailable chunk must not block flags indefinitely.
  #start(
    deadline = Date.now() +
      Math.min(3000, this.#host.config.feature_flag_request_timeout_ms)
  ) {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#hooks.disabled() || this.#gaveUp || this.#host.signal.aborted) {
      FlagLoader.#settle(this.#waiting, "skipped");
      return;
    }
    if (this.loading) {
      this.#again = true;
      return;
    }
    const remaining = deadline - Date.now();
    const waitingForFeatures = this.#hooks.beforeFlags();
    if (remaining > 0 && waitingForFeatures.length > 0) {
      const timer = setTimeout(() => this.#start(0), remaining);
      this.#timer = timer;
      const resume = async () => {
        await Promise.allSettled(waitingForFeatures);
        if (this.#timer === timer) {
          this.#start(deadline);
        }
      };
      void resume();
      return;
    }
    const partial =
      this.#host.config.advanced_only_evaluate_survey_feature_flags === true;
    const path = `/flags/?v=4${partial ? "&only_evaluate_survey_feature_flags=true" : ""}`;
    const body = this.#body();
    const generation = this.#generation;
    const waiting = this.#waiting;
    this.#waiting = new Set();
    this.#current = waiting;
    this.loading = true;
    let retries = Math.max(
      0,
      this.#host.config.feature_flag_request_max_retries
    );
    const attempt = () => {
      if (generation !== this.#generation || this.#hooks.disabled()) {
        this.loading = false;
        FlagLoader.#settle(waiting, "skipped");
        this.#next();
        return;
      }
      this.request(path, body, (reply) => {
        const temporary =
          reply.statusCode === 502 ||
          reply.statusCode === 504 ||
          errorName(reply) === "AbortError";
        if (temporary && retries > 0 && generation === this.#generation) {
          retries -= 1;
          this.#retry = setTimeout(attempt, retryWait);
          return;
        }
        this.loading = false;
        if (generation === this.#generation) {
          this.#read(reply, body, partial, waiting);
        }
        this.#next();
      });
    };
    attempt();
  }
  #next() {
    if (this.#again) {
      this.#again = false;
      this.#start();
    }
  }

  #countFailure(reply: RequestReply) {
    if (reply.statusCode !== 0) {
      this.#failures = 0;
      return;
    }
    if (!navigator.onLine) {
      return;
    }
    this.#failures += 1;
    if (this.#failures === failureLimit) {
      this.#host.log.warn(
        "Feature flag requests do not reach PostHog. They resume when the browser is online again."
      );
    }
  }
  static #errorsOf(reply: RequestReply, body: Properties) {
    const errors: string[] = [];
    if (reply.error) {
      errors.push(
        errorName(reply) === "AbortError" ? "timeout" : "connection_error"
      );
    } else if (reply.statusCode !== 200) {
      errors.push(`api_error_${reply.statusCode}`);
    }
    if (body.errorsWhileComputingFlags) {
      errors.push("errors_while_computing_flags");
    }
    if (textsOf(body.quotaLimited).includes("feature_flags")) {
      errors.push("quota_limited");
    }
    return errors;
  }
  #read(
    reply: RequestReply,
    sent: Properties,
    partial: boolean,
    waiting: Set<(status: LoadStatus) => void>
  ) {
    const failed = reply.statusCode !== 200;
    this.#countFailure(reply);
    if (!failed && !this.#again) {
      this.previousId = undefined;
    }
    if (sent.disable_flags && !this.#again) {
      FlagLoader.#settle(waiting, "skipped");
      return;
    }
    this.fresh = !failed;
    const body = recordOf(reply.json);
    const errors = FlagLoader.#errorsOf(reply, body);
    this.#cache.set({ [stored.flagErrors]: errors });
    const flags = readFlags(body);
    if (errors.includes("quota_limited")) {
      this.#host.log.warn("The project has no feature flag quota left.");
    } else {
      this.#cache.apply(body, flags, { failed, partial });
      this.#hooks.onReply(failed);
    }
    FlagLoader.#settle(
      waiting,
      errors.length > 0 || !flags ? "error" : "loaded"
    );
  }

  /** Read one payload without storing or reporting anything. */
  readRemote(key: string, listener: (payload?: string) => void) {
    const body: Properties = {
      distinct_id: this.#host.distinctId,
      person_properties: { ...library },
      token: this.#host.config.token,
      ...this.selection,
    };
    this.request("/flags/?v=2", body, ({ json }) => {
      const payloads = readFlags(recordOf(json))?.payloads ?? {};
      if (!isEmpty(payloads) || json) {
        listener(textOf(payloads[key]));
      }
    });
  }

  /** Forget the current request, whose reply will never arrive. */
  abandon() {
    this.reset();
    this.loading = false;
  }
  reset() {
    this.#generation += 1;
    this.#again = false;
    this.fresh = false;
    this.paused = false;
    this.previousId = undefined;
    this.#failures = 0;
    clearTimeout(this.#timer);
    clearTimeout(this.#retry);
    this.#timer = undefined;
    if (this.#retry !== undefined) {
      this.#retry = undefined;
      this.loading = false;
    }
    FlagLoader.#settle(this.#waiting, "cancelled");
    FlagLoader.#settle(this.#current, "cancelled");
  }
}
