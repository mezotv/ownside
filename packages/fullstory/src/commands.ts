import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { messages } from "./api-types.js";
import type {
  Argument,
  Call,
  Disconnect,
  EventEntry,
  Observation,
  ObserveOptions,
  Result,
} from "./api-types.js";
import { describeValue } from "./describe.js";
import { readInitConfig } from "./init-config.js";
import type { InitConfig } from "./init-config.js";
import { kinds } from "./kinds.js";
import { scopes, sourceEvent } from "./variables.js";
import type { PropertyChange, Variables } from "./variables.js";

const longestStatType = 1024;
const longestStat = 8192;

/** Commands that also work while nothing is recorded. */
export const alwaysAnswered = new Set(["getConfig", "observe"]);
const forFrames = new Set([
  "getConfig",
  "getFullstoryId",
  "getSession",
  "init",
  "observe",
  "setProperties",
  "source",
  "trackEvent",
]);

/** What the commands need to know. */
export interface CommandContext {
  /** Apply the rules for addresses to a text. */
  clean: (text: string) => string;
  config: (options: Value) => Value;
  init: InitConfig | undefined;
  inFrame: boolean;
  isStarted: boolean;
  /** Describe a message of the page, unless there were too many. */
  log: (level: string, texts: string[]) => EventEntry | undefined;
  nodeId: (node: Argument) => number;
  observe: (options: ObserveOptions) => Disconnect | undefined;
  /** A hash of the user of the current session. */
  savedHash: string | undefined;
  session: (format: Value) => Value;
  variables: Variables;
}

/** An answer that waits until it is clear whether the page is recorded. */
export interface Answer {
  reject: (message?: string) => void;
  resolve: () => void;
}

export interface Outcome {
  /** A new user ID, or an empty text for a user who signed out. */
  appId?: string;
  accepted: Answer[];
  consent?: boolean;
  /** Record what the page writes to the console. */
  console?: boolean;
  /** The page asked to start or to stop. */
  enabled?: boolean;
  events: EventEntry[];
  init?: InitConfig;
  /** A callback waits for the start of the recording. */
  observesStart: boolean;
  refused: Answer[];
  /** Another user signed in, so that another session must begin. */
  reidentified: boolean;
  /** The user as they are after the last command that changed them. */
  userChange?: Observation;
}

export const answerNothing = (): Result => undefined;

/** Name the callbacks of a call that has none for its result. */
const answerOf = (
  [_name, _argument, _source, resolve, reject]: Call,
  read: () => Result,
  refusal: string = messages.disabled
): Answer => ({
  reject: (message = refusal) => {
    if (reject && isCallable(reject)) {
      reject(new Error(message));
    }
  },
  resolve: () => {
    if (resolve && isCallable(resolve)) {
      resolve(read());
    }
  },
});

/** Observers pass a function, which data cannot contain. */
export const dataOf = (argument: Argument): Value =>
  // SAFETY: Reading a field checks its type, and functions have none that data can have.
  argument as Value;

const readLog = (value: Value) => {
  const { level, msg } = Array.isArray(value)
    ? { level: value[0], msg: value[1] }
    : fieldsOf(value);
  return {
    level: isText(level) ? level : "log",
    texts: msg ? [String(msg)] : [],
  };
};

/** Run commands one after another and gather what they ask for. */
export class CommandBatch {
  readonly outcome: Outcome = {
    accepted: [],
    events: [],
    observesStart: false,
    refused: [],
    reidentified: false,
  };
  readonly #context: CommandContext;

  constructor(context: CommandContext) {
    this.#context = context;
  }

  run(call: Call) {
    const [name, argument] = call;
    const value = dataOf(argument);
    const fields = fieldsOf(value);
    switch (name) {
      case "event": {
        this.#track(
          call,
          "n" in fields ? { name: fields.n, properties: fields.p } : fields
        );
        break;
      }
      case "trackEvent": {
        this.#track(call, fields);
        break;
      }
      case "user": {
        this.#set(call, { properties: value, type: "user" });
        break;
      }
      case "setProperties":
      case "setVars": {
        const [type, properties] = listOf(value);
        this.#set(call, Array.isArray(value) ? { properties, type } : fields);
        break;
      }
      case "setPage": {
        this.#set(call, {
          properties: fields.properties || value,
          type: "page",
        });
        break;
      }
      case "consent": {
        this.#identify(call, { consent: value });
        break;
      }
      case "setIdentity": {
        this.#identify(call, isFields(value) ? fields : { uid: value });
        break;
      }
      case "rec":
      case "restart":
      case "shutdown":
      case "start": {
        this.#switch(
          call,
          name === "rec" ? Boolean(value) : name !== "shutdown"
        );
        break;
      }
      default: {
        this.#other(call, value, fields);
      }
    }
  }

  #other(call: Call, value: Value, fields: Fields) {
    const { outcome } = this;
    const context = this.#context;
    switch (call[0]) {
      case "getConfig": {
        answerOf(call, () => context.config(value)).resolve();
        break;
      }
      case "getFullstoryId": {
        this.#accept(call, () => context.nodeId(call[1]));
        break;
      }
      case "getSession": {
        this.#accept(call, () => context.session(fields.format));
        break;
      }
      case "init": {
        this.#init(call, value);
        break;
      }
      case "log": {
        const { level, texts } = readLog(value);
        const event = this.#allows(call) && context.log(level, texts);
        if (event) {
          outcome.events.push(event);
          this.#accept(call);
        }
        break;
      }
      case "observe": {
        this.#observe(call);
        break;
      }
      case "setConfig": {
        if (this.#allows(call)) {
          outcome.console = fields.console === true;
          this.#accept(call);
        }
        break;
      }
      case "source": {
        outcome.events.push(
          sourceEvent("default", "source", fieldsOf(fields.source))
        );
        this.#accept(call);
        break;
      }
      case "stat": {
        this.#count(call, fields);
        break;
      }
      default:
    }
  }

  #accept(call: Call, read: () => Result = answerNothing) {
    const { outcome } = this;
    const list =
      outcome.enabled !== false || alwaysAnswered.has(call[0])
        ? outcome.accepted
        : outcome.refused;
    list.push(answerOf(call, read));
  }

  #refuse(call: Call, message: string) {
    this.outcome.refused.push(answerOf(call, answerNothing, message));
  }

  /** Frames can describe themselves, but not the visitor or the page around them. */
  #allows(call: Call, name = call[0], type?: Value) {
    if (
      !this.#context.inFrame ||
      (forFrames.has(name) && (name !== "setProperties" || type === "document"))
    ) {
      return true;
    }
    this.#refuse(call, `FS.${name}() is not available in an inner frame`);
    return false;
  }

  #switch(call: Call, enabled: boolean) {
    if (!this.#allows(call, enabled ? "restart" : "shutdown")) {
      return;
    }
    if (enabled) {
      this.outcome.enabled = true;
      this.#accept(call);
    } else {
      this.#accept(call);
      this.outcome.enabled = false;
    }
  }

  #track(call: Call, { name, properties, schema }: Fields) {
    if (isText(name)) {
      this.#apply(call, { event: name, properties, schema });
    }
    this.#accept(call);
  }

  #set(call: Call, { properties, schema, type }: Fields) {
    if (type === "session" || !this.#allows(call, "setProperties", type)) {
      return;
    }
    const scope = scopes.find((known) => known === type);
    if (scope) {
      this.#apply(call, { properties, schema, scope });
    }
    this.#accept(call);
  }

  #identify(call: Call, options: Fields) {
    if (!this.#allows(call, "setIdentity")) {
      return;
    }
    const setUser = (properties: Fields, schema?: Value) =>
      this.#apply(call, { properties, schema, scope: "user" });
    if ("consent" in options) {
      this.outcome.consent = Boolean(options.consent ?? false);
    }
    if ("uid" in options) {
      setUser({ uid: options.uid });
    }
    if ("properties" in options) {
      setUser(fieldsOf(options.properties), options.schema);
    }
    if (options.anonymous) {
      setUser({ uid: false });
    }
    this.#accept(call);
  }

  #apply(
    [_name, _argument, source, _resolve, _reject, version]: Call,
    change: Omit<PropertyChange, "source" | "version">
  ) {
    const { outcome } = this;
    const { savedHash, variables } = this.#context;
    const { appId, events, reidentified, userChanged } = variables.apply(
      {
        ...change,
        source: isText(source) ? { integration: source } : fieldsOf(source),
        version: version === 2 ? 2 : 1,
      },
      outcome.appId ?? savedHash
    );
    if (userChanged) {
      outcome.userChange = { user: variables.user ?? null };
    }
    if (reidentified) {
      // What was said before belongs to the user before.
      outcome.events = outcome.events.filter(
        ({ Args, Kind }) => Kind === kinds.variables && Args[0] === "document"
      );
      outcome.reidentified = true;
      outcome.refused.push(...outcome.accepted);
      outcome.accepted = [];
    }
    if (appId !== undefined) {
      outcome.appId = appId;
    }
    outcome.events.push(...events);
  }

  #observe(call: Call) {
    // SAFETY: The callback is checked before anything uses the options.
    const options = (call[1] ?? {}) as ObserveOptions;
    const handle = this.#context.observe(options);
    if (!handle) {
      this.#refuse(call, "Invalid event type or missing callback");
      return;
    }
    this.outcome.observesStart ||= options.type === "start";
    this.#accept(call, () => handle);
  }

  #init(call: Call, value: Value) {
    const { init, isStarted } = this.#context;
    if (isStarted) {
      this.#refuse(call, "Capture already started - init rejected.");
      return;
    }
    const config = readInitConfig(value, this.outcome.init ?? init);
    if (config) {
      this.outcome.init = config;
      this.#accept(call);
    } else {
      this.#refuse(
        call,
        "Init config rejected: Init Api - invalid options config, must be an object"
      );
    }
  }

  #count(
    call: Call,
    { eventType, event_type: early, payload, properties }: Fields
  ) {
    if (!this.#allows(call)) {
      return;
    }
    const name = eventType || early;
    const type = isText(name) ? name.trim().slice(0, longestStatType) : "";
    const { clean } = this.#context;
    this.outcome.events.push({
      Args: [type],
      Kind: kinds.stat,
      resolve: () => [
        type,
        clean(describeValue(payload || properties, longestStat)),
      ],
    });
    this.#accept(call);
  }
}
