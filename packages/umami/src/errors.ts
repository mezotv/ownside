import { pause, quietly } from "@ownside/core/async";
import { isFields, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { scrub, scrubField, scrubPath, scrubTags } from "./scrub.js";
import type { BeforeSend, ExceptionOptions, Thrown } from "./types.js";

const queueLimit = 20;
const minuteLimit = 20;
const attempts = 3;
const bodyLimit = 48_000;
const repeatDelay = 1000;

interface Report {
  cache: string | undefined;
  payload: Fields;
}
interface ReporterOptions {
  cache: () => string | undefined;
  disabled: () => boolean;
  environment: string;
  /** Post a body with the shared credentials and headers. */
  post: (body: string, cache: string | undefined) => Promise<Response>;
  handler: () => BeforeSend | undefined;
  page: () => Fields;
  release: string;
  signal: AbortSignal;
  /** Let flush() wait for reports in the queue. */
  track: (work: Promise<void>) => void;
  updateCache: (cache: string) => void;
}

const describe = (thrown: Thrown) => {
  const source = thrown instanceof Error || isFields(thrown) ? thrown : {};
  return {
    message: scrub(
      textOf(source.message) ??
        textOf(thrown instanceof Error ? "" : thrown) ??
        "Non-Error exception"
    ),
    name: scrubField(textOf(source.name) ?? "Error", 200) || "Error",
    stack: scrubField(source.stack, 16_000),
  };
};

/** Limit repeated and frequent reports, as Umami does. */
const createLimiter = () => {
  const recent = new WeakMap<object, number>();
  let minute = 0;
  let count = 0;
  let resumeAt = 0;
  return {
    accepts(thrown: Thrown, now: number) {
      const current = Math.floor(now / 60_000);
      if (now < resumeAt) {
        return false;
      }
      if (current !== minute) {
        minute = current;
        count = 0;
      }
      if (count >= minuteLimit) {
        return false;
      }
      if (thrown instanceof Object) {
        if (now - (recent.get(thrown) ?? 0) < repeatDelay) {
          return false;
        }
        recent.set(thrown, now);
      }
      count += 1;
      return true;
    },
    backOff(header: string | null) {
      const seconds = Math.max(1, Math.min(Number(header) || 60, 300));
      resumeAt = Date.now() + seconds * 1000;
    },
  };
};

/** Send exceptions one at a time and retry when the collector fails. */
export const errorReporter = ({
  cache,
  disabled,
  environment,
  handler,
  page,
  post,
  release,
  signal,
  track,
  updateCache,
}: ReporterOptions) => {
  const queue: Report[] = [];
  const limiter = createLimiter();
  let inHandler = false;
  let sending = false;

  /** Returns true when the report needs another attempt. */
  const attempt = async (body: string, report: Report) => {
    const response = await quietly(post(body, report.cache));
    if (!response) {
      return true;
    }
    if (response.ok) {
      const reply = await quietly(response.text());
      const next = textOf(parseFields(reply)?.cache);
      if (
        next &&
        !signal.aborted &&
        cache() === report.cache &&
        page().id === report.payload.id
      ) {
        updateCache(next);
      }
      return false;
    }
    if (response.status === 429) {
      queue.length = 0;
      limiter.backOff(response.headers.get("Retry-After"));
    }
    return response.status >= 500;
  };

  const deliver = async (
    body: string,
    report: Report,
    failures = 0
  ): Promise<void> => {
    if (disabled() || signal.aborted) {
      return;
    }
    if ((await attempt(body, report)) && failures + 1 < attempts) {
      await pause(signal, 1000 * 2 ** failures);
      await deliver(body, report, failures + 1);
    }
  };

  const drain = async (): Promise<void> => {
    const report = queue.shift();
    if (!report) {
      return;
    }
    const body = JSON.stringify({ payload: report.payload, type: "error" });
    if (new TextEncoder().encode(body).byteLength <= bodyLimit) {
      await deliver(body, report);
    }
    await drain();
  };

  const deliverAll = async () => {
    await quietly(drain());
    sending = false;
  };

  const edit = async (payload: Fields) => {
    const hook = handler();
    inHandler = true;
    let result: ReturnType<BeforeSend>;
    try {
      result = hook ? hook("error", payload) : payload;
    } finally {
      // An error thrown inside the handler must not call the handler again.
      inHandler = false;
    }
    return await result;
  };

  const capture = async (
    thrown: Thrown,
    options: ExceptionOptions,
    handled: boolean
  ) => {
    if (inHandler || disabled() || queue.length >= queueLimit) {
      return;
    }
    const timestamp = Date.now();
    if (!limiter.accepts(thrown, timestamp)) {
      return;
    }
    const { id, language, salt, screen, url, website } = page();
    const known = cache();
    const fixed = {
      eventId: crypto.randomUUID(),
      timestamp,
      version: 1,
      website,
    };
    const payload: Fields = {
      ...fixed,
      ...describe(thrown),
      environment: scrub(options.environment || environment, 50),
      handled,
      id,
      language,
      release: scrub(options.release || release, 100),
      salt,
      screen,
      tags: scrubTags(options.tags),
      url: scrubPath(textOf(url) ?? ""),
    };
    if (options.fingerprint?.length) {
      payload.fingerprint = options.fingerprint
        .slice(0, 5)
        .map((part) => scrub(part, 200));
    }
    const edited = await edit(payload);
    if (!edited || disabled() || signal.aborted) {
      return;
    }
    queue.push({ cache: known, payload: { ...edited, ...fixed } });
    if (!sending) {
      sending = true;
      // The page only waits until its report is in the queue.
      track(deliverAll());
    }
  };
  // Error reporting must never cause another error on the page.
  const report = async (
    thrown: Thrown,
    options: ExceptionOptions = {},
    handled = true
  ) => {
    await quietly(capture(thrown, options, handled));
  };

  window.addEventListener(
    "error",
    ({ colno, error, filename, lineno, message }) => {
      if (message) {
        const thrown: Thrown = error || {
          message,
          name: "Error",
          stack: filename ? `at ${filename}:${lineno}:${colno}` : "",
        };
        report(thrown, {}, false);
      }
    },
    { signal }
  );
  window.addEventListener(
    "unhandledrejection",
    ({ reason }) => {
      report(reason, {}, false);
    },
    { signal }
  );
  return report;
};
