import type { StackEntry } from "./encoder.js";
import { hashText, combineHashes } from "./hash.js";
import {
  arrayOf,
  guarded,
  isFailure,
  isItems,
  isString,
  itemsOf,
  member,
  numericOf,
  stringOf,
  tagOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { MessageName } from "./schema.js";
import type { Sink } from "./sink.js";
import { isThirdParty } from "./third-parties.js";

const minute = 60_000;
const nearby = 1000;
const errorStateWindow = 600;
const mostExceptions = 100;
const mostRepeats = 100;
const repeatWindow = 300_000;
const repeatNotice =
  "LogRocket: the same event came too often, so its repeats are left out. See https://docs.logrocket.com/docs/duplicate-event-limit";
const reduxLoggerLabels = new Set([
  "%c action    ",
  "%c action",
  "%c error     ",
  "%c error",
  "%c next state",
  "%c prev state",
]);

export interface OpenRequest {
  browserHref: string;
  method: string | undefined;
  operationName?: string | undefined;
  operationType?: string | undefined;
  time: number;
  url: string | undefined;
}
interface Recent {
  seqID: number;
  time: number;
}
interface EnrichOptions {
  auditRequest: (body: string, requestID: string) => void;
  onRequest: (url: string) => void;
  release: string | undefined;
  sink: Sink;
  user: () =>
    | { email?: string | undefined; name?: string | undefined }
    | undefined;
}
interface EventDetails {
  href: string;
  stack: StackEntry[] | undefined;
  time: number;
}
export interface Enriched {
  causes: number[];
  /** Occurrences of the same event, which can end its recording. */
  isDropped: boolean;
  isNetworkError: boolean;
}

const readOperation = (body: Item) => {
  const parsed = isString(body) ? guarded((): Item => JSON.parse(body)) : body;
  const query = stringOf(member(parsed, "query"));
  const [, operationType, operationName] =
    /(?<type>query|mutation) (?<name>[a-z_-]+)/iu.exec(query?.trim() ?? "") ??
    [];
  return { operationName, operationType };
};
const hashLog = (args: readonly Item[], level: string) => {
  const texts = args.map((value) => {
    if (isString(value)) {
      return value;
    }
    if (isFailure(value)) {
      return tagOf(value) === "Error" ? `${value.name}: ${value.message}` : "";
    }
    if (tagOf(value) === "Object") {
      return Object.keys(itemsOf(value)).join(",");
    }
    const printed = ["Array", "Boolean", "Null", "Number", "Undefined"];
    return printed.includes(tagOf(value))
      ? (guarded(() => String(value)) ?? "")
      : "";
  });
  return texts.some(Boolean)
    ? combineHashes([...texts, level].map(hashText))
    : undefined;
};
const hashException = (data: Items, stack: readonly StackEntry[]) => {
  const message = member(data.message, "message") || data.message;
  return combineHashes([
    hashText(stringOf(message)),
    hashText(stringOf(data.exceptionType)),
    hashText(stringOf(data.errorType)),
    ...stack.map((entry) =>
      combineHashes([
        hashText(entry.fileName),
        hashText(entry.functionName),
        // A missing place leaves the hash as it is, which a zero would not.
        entry.columnNumber ?? Number.NaN,
        entry.lineNumber ?? Number.NaN,
      ])
    ),
  ]);
};

const isGraphqlFailure = (data: Items) => {
  const status = numericOf(data.status) ?? 0;
  if (
    status < 200 ||
    status >= 400 ||
    !data.operationName ||
    !data.operationType ||
    !data.body
  ) {
    return false;
  }
  const { body } = data;
  const parsed = isString(body) ? guarded((): Item => JSON.parse(body)) : body;
  return arrayOf(member(parsed, "errors")).length > 0;
};
const isReduxLogger = (data: Items) => {
  const args = arrayOf(data.args);
  const [first] = args;
  return args.length === 3 && isString(first) && reduxLoggerLabels.has(first);
};
/** Count how often each key occurs. */
const createCounter = () => {
  const counts = new Map<number | string, number>();
  return {
    add(key: number | string) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return count;
    },
    clear: () => counts.clear(),
    restore(stored: Item) {
      for (const [key, value] of Object.entries(itemsOf(stored))) {
        const count = numericOf(value);
        if (count !== undefined) {
          counts.set(Number(key), count);
        }
      }
    },
    set: (key: number | string, count: number) => counts.set(key, count),
    store: () => Object.fromEntries(counts),
  };
};
/** The newest events, which can turn out to be the cause of a later one. */
const createRecent = () => {
  let entries: Recent[] = [];
  return {
    add(entry: Recent) {
      const oldest = Date.now() - nearby;
      const first = entries.findIndex(({ time }) => time >= oldest);
      entries = [...(first === -1 ? [] : entries.slice(first)), entry];
    },
    clear() {
      entries = [];
    },
    /** Take the entries within a time span, latest first. */
    take(span: number) {
      const taken: number[] = [];
      for (;;) {
        const latest = entries.at(-1);
        if (!latest || Date.now() - latest.time > span) {
          return taken;
        }
        taken.push(latest.seqID);
        entries.pop();
      }
    },
  };
};

/** Add what the recorder knows to an event: repeats, causes, requests and the user. */
export const createEnrichment = ({
  auditRequest,
  onRequest,
  release,
  sink,
  user,
}: EnrichOptions) => {
  const open = new Map<string, OpenRequest>();
  const readable: ReadonlyMap<string, OpenRequest> = open;
  const exceptions = createCounter();
  const failures = createCounter();
  const logs = createCounter();
  const actions = createCounter();
  const logTimes = new Map<number, number>();
  const networkErrors = createRecent();
  const recentExceptions = createRecent();
  const state = {
    allowsThirdParties: false,
    lastClick: 0,
    lastNetworkError: 0,
  };
  let exceptionCount = 0;
  let exceptionReset = Date.now();
  let didWarnAboutReduxLogger = false;

  const addPage = (data: Items) => {
    data.release = release;
    data.browserUseragent = navigator.userAgent;
    const known = user();
    if (known) {
      data.userEmail = known.email;
      data.userName = known.name;
    }
  };
  const openRequest = (data: Items, { href, time }: EventDetails) => {
    const id = String(data.reqId);
    const url = stringOf(data.url);
    open.set(id, {
      browserHref: href,
      method: stringOf(data.method),
      time,
      url,
      ...readOperation(data.body),
    });
    if (url) {
      onRequest(url);
    }
    const { body } = data;
    const text =
      tagOf(body) === "Object" ? guarded(() => JSON.stringify(body)) : body;
    if (isString(text) && text) {
      auditRequest(text, id);
    }
  };
  const closeRequest = (data: Items, { href, time }: EventDetails) => {
    const id = String(data.reqId);
    const request = open.get(id);
    open.delete(id);
    if (request) {
      data.url = request.url || data.url;
      data.duration = time - request.time;
      data.operationName = request.operationName ?? data.operationName;
      data.operationType = request.operationType ?? data.operationType;
    }
    data.browserHref = href;
    const isOpaque =
      data.responseType === "OPAQUE" || data.responseType === "OPAQUEREDIRECT";
    const status = numericOf(data.status);
    const isFailed = status !== undefined && (status >= 400 || status === 0);
    const isGraphql = !isOpaque && isGraphqlFailure(data);
    if (isOpaque || (!isFailed && !isGraphql)) {
      return false;
    }
    state.lastNetworkError = Date.now();
    data.isGraphqlError = isGraphql;
    data.forceIngest = Date.now() - state.lastClick <= nearby;
    const url = stringOf(data.url) ?? "";
    data.count = failures.add(hashText(url));
    addPage(data);
    if (!state.allowsThirdParties && isThirdParty(url)) {
      data.skipAnalyticsIngestion = true;
    }
    return true;
  };
  /** Undefined means that too many exceptions were reported within a minute. */
  const describeException = (
    data: Items,
    { href, stack = [] }: EventDetails
  ) => {
    const now = Date.now();
    if (now - exceptionReset > minute) {
      exceptionCount = 0;
      exceptionReset = now;
    }
    exceptionCount += 1;
    if (exceptionCount > mostExceptions) {
      return;
    }
    if (exceptionCount === mostExceptions) {
      data.message =
        "LogRocket: Exception limit per minute was reached, further exceptions in this minute are suppressed.";
    }
    data.forceIngest =
      now - state.lastClick <= nearby || now - state.lastNetworkError <= nearby;
    const hash = hashException(data, stack);
    const count = exceptions.add(hash);
    data.hashCode = String(hash);
    data.count = count;
    addPage(data);
    data.browserHref = data.browserHref
      ? sink.sanitizeUrl(stringOf(data.browserHref))
      : href;
    return {
      causes: count <= mostRepeats ? networkErrors.take(nearby) : [],
      count,
    };
  };
  const countLog = (data: Items, time: number) => {
    const hash = hashLog(arrayOf(data.args), String(data.logLevel));
    if (hash === undefined) {
      return 0;
    }
    const count = logs.add(hash);
    if (count === 1) {
      logTimes.set(hash, time);
    }
    if (time - (logTimes.get(hash) ?? time) <= repeatWindow) {
      return count;
    }
    logs.set(hash, 1);
    logTimes.set(hash, time);
    return 1;
  };
  const dropped: Enriched = {
    causes: [],
    isDropped: true,
    isNetworkError: false,
  };

  return {
    /** Complete an event before it gets its number. */
    enrich(
      type: MessageName,
      data: Items,
      details: EventDetails,
      canWarn: boolean
    ): Enriched {
      const kept: Enriched = {
        causes: [],
        isDropped: false,
        isNetworkError: false,
      };
      switch (type) {
        case "network.RequestEvent": {
          openRequest(data, details);
          return kept;
        }
        case "network.ResponseEvent": {
          return { ...kept, isNetworkError: closeRequest(data, details) };
        }
        case "core.Exception": {
          const described = describeException(data, details);
          if (!described || described.count > mostRepeats) {
            return dropped;
          }
          if (described.count === mostRepeats) {
            data.message = repeatNotice;
          }
          return { ...kept, causes: described.causes };
        }
        case "core.LogEvent": {
          if (isReduxLogger(data)) {
            if (!didWarnAboutReduxLogger && canWarn) {
              didWarnAboutReduxLogger = true;
              sink.log(
                "warn",
                "LogRocket: output of redux-logger is not recorded. Add the Redux middleware of this package instead: https://docs.logrocket.com/docs/redux-middleware"
              );
            }
            return dropped;
          }
          const count = countLog(data, details.time);
          if (count === mostRepeats) {
            data.args = [repeatNotice];
          }
          return count > mostRepeats ? dropped : kept;
        }
        case "filter.ErrorState": {
          return {
            ...kept,
            causes: [
              ...recentExceptions.take(errorStateWindow),
              ...networkErrors.take(errorStateWindow),
            ],
          };
        }
        case "redux.ReduxAction": {
          const { action } = data;
          const name = isItems(action) ? stringOf(action.type) : undefined;
          if (name) {
            data.count = actions.add(name);
          }
          return kept;
        }
        default: {
          return kept;
        }
      }
    },
    open: readable,
    /** Keep a failure as a possible cause of what follows. */
    remember(type: MessageName, isNetworkError: boolean, entry: Recent) {
      if (type === "core.Exception") {
        recentExceptions.add(entry);
      }
      if (isNetworkError) {
        networkErrors.add(entry);
      }
    },
    reset() {
      for (const counter of [exceptions, actions, failures]) {
        counter.clear();
      }
      open.clear();
      networkErrors.clear();
      recentExceptions.clear();
      Object.assign(state, {
        allowsThirdParties: false,
        lastClick: 0,
        lastNetworkError: 0,
      });
    },
    restore(stored: Items) {
      exceptions.restore(stored.exceptions);
      failures.restore(stored.failedNetwork);
      state.allowsThirdParties = stored.allowThirdPartyUrls === true;
    },
    state,
    store: () => ({
      exceptions: exceptions.store(),
      failedNetwork: failures.store(),
    }),
  };
};
export type Enrichment = ReturnType<typeof createEnrichment>;
