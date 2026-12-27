import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { describeUser, Recorder } from "./client.js";
import type {
  IdentifiedUser,
  MetadataCallback,
  MetadataOptions,
} from "./client.js";
import type { Entry } from "./codes.js";
import { allowsAds, statusFor, StorageSource } from "./consent.js";
import type { StorageChoice } from "./consent.js";
import type { ClaritySettings } from "./settings.js";
import { version } from "./uploader.js";

export type {
  IdentifiedUser,
  MetadataCallback,
  MetadataOptions,
} from "./client.js";
export type { StorageChoice, StorageStatus } from "./consent.js";
export type { ClaritySettings } from "./settings.js";
export type { Identity } from "./uploader.js";

const defaultUpload = "https://q.clarity.ms/collect";
const syncPixel = "https://c.clarity.ms/c.gif";
const tagCookies = ["_uetmsclkid", "_uetvid", "_clck"];

export interface ClarityOptions extends Partial<ClaritySettings> {
  /** Match the visitor with other Microsoft sites once ad storage is allowed. */
  advertisingSync?: boolean;
  /** Defaults to true. Pass false until the visitor agrees to recording. */
  consent?: boolean;
  projectId: string;
}
export type InstallOptions = Partial<ClarityOptions>;

/** Fill in what the script at clarity.ms/tag/<project> adds to its start command. */
const projectSettings = ({
  advertisingSync: _sync,
  consent: _consent,
  ...settings
}: InstallOptions): Partial<ClaritySettings> => ({
  cookies: tagCookies,
  upload: defaultUpload,
  ...settings,
});

export type ClarityCommand =
  | [name: "consent", allowed?: boolean]
  | [name: "consentv2", choice?: StorageChoice]
  | [name: "dlog", dimension: number, value: string]
  | [name: "event", name: string, value?: string | undefined]
  | [name: "hashText", hash: string]
  | [
      name: "identify",
      user: string,
      session?: string | null | undefined,
      page?: string | null | undefined,
      hint?: string | null | undefined,
    ]
  | [name: "maxMetric", metric: number, value: number]
  | [
      name: "metadata",
      receive: MetadataCallback,
      wait?: boolean,
      recall?: boolean,
      consentInfo?: boolean,
    ]
  | [name: "measure", task: (...events: Event[]) => void]
  | [name: "pause" | "resume" | "stop" | "time"]
  | [name: "queue", entry: Entry, plan?: boolean]
  | [name: "register", stop: () => void]
  | [name: "schedule", work: () => Promise<void> | void, priority?: number]
  | [name: "set", name: string, value: string | readonly string[]]
  | [name: "signal", receive: (signal: string) => void]
  | [name: "start", settings?: Partial<ClaritySettings>]
  | [name: "upgrade", reason: string];
type Result =
  | ((...events: Event[]) => void)
  | Promise<IdentifiedUser>
  | Promise<void>
  | number
  | string
  | undefined;
type ClarityFunction = ((...command: ClarityCommand) => Result) & {
  q?: Iterable<ClarityCommand[number]>[];
  t?: boolean;
  v?: string;
};
interface Globals extends Window {
  clarity?: ClarityFunction;
}

/** Whether a command withdraws the storage of the visitor ID. */
const refusesStorage = (command: ClarityCommand) => {
  if (command[0] === "consent") {
    return command[1] === false;
  }
  if (command[0] !== "consentv2") {
    return false;
  }
  const { analytics_Storage: choice } = command[1] ?? statusFor(false, 0);
  return choice !== undefined && String(choice).toLowerCase() !== "granted";
};
const act = (recorder: Recorder, command: ClarityCommand) => {
  switch (command[0]) {
    case "consent": {
      recorder.allowStorage(command[1] ?? true);
      return;
    }
    case "consentv2": {
      recorder.setStorage(command[1]);
      return;
    }
    case "dlog": {
      recorder.label(command[1], command[2]);
      return;
    }
    case "event": {
      recorder.event(command[1], command[2]);
      return;
    }
    case "maxMetric": {
      recorder.maximum(command[1], command[2]);
      return;
    }
    case "metadata": {
      const [, receive, wait = true, repeat = false, storage = false] = command;
      recorder.metadata(receive, {
        includeStorage: storage,
        repeat,
        waitForPlayback: wait,
      });
      return;
    }
    case "pause": {
      recorder.pause();
      return;
    }
    case "queue": {
      recorder.queue(command[1], command[2]);
      return;
    }
    case "register": {
      recorder.onEnd(command[1]);
      return;
    }
    case "resume": {
      recorder.resume();
      return;
    }
    case "set": {
      recorder.set(command[1], command[2]);
      return;
    }
    case "signal": {
      recorder.signals(command[1]);
      return;
    }
    case "start": {
      recorder.start(command[1]);
      return;
    }
    case "stop": {
      recorder.stop();
      return;
    }
    case "upgrade": {
      recorder.upgrade(command[1]);
      break;
    }
    default:
  }
};

const perform = (recorder: Recorder, command: ClarityCommand): Result => {
  if (command[0] === "hashText") {
    return recorder.textByHash(command[1]);
  }
  if (command[0] === "identify") {
    const [, user, session, page, hint] = command;
    return recorder.identify(user, session, page, hint);
  }
  if (command[0] === "measure") {
    return recorder.measure(command[1]);
  }
  if (command[0] === "schedule") {
    return recorder.schedule(command[1], command[2] === 1);
  }
  if (command[0] === "time") {
    return recorder.time();
  }
  act(recorder, command);
};
const pixel = () => {
  const image = new Image();
  image.src = syncPixel;
};

/** Ask Microsoft to match the visitor if ad storage is allowed. */
const matchVisitor =
  (recorder: Recorder): MetadataCallback =>
  (_identity, _playback, storage) => {
    const { signal } = recorder;
    if (!storage || !allowsAds(storage) || signal.aborted) {
      return;
    }
    if (document.readyState === "complete") {
      pixel();
    } else {
      window.addEventListener("load", pixel, { once: true, signal });
    }
  };

/** The commands that the script at clarity.ms/tag/<project> adds after its start. */
const tagCommands = (recorder: Recorder, sync: boolean): ClarityCommand[] => [
  ...(sync
    ? [
        [
          "metadata",
          matchVisitor(recorder),
          false,
          true,
          true,
        ] satisfies ClarityCommand,
      ]
    : []),
  ["metadata", () => recorder.set("C_IS", "0"), false, true],
  ["set", "C_IS", "0"],
];

/** Commands that need no run, or that mean nothing without one. */
const immediate = new Set<ClarityCommand[0]>([
  "hashText",
  "measure",
  "metadata",
  "queue",
  "register",
  "signal",
  "time",
]);

/**
 * Clarity keeps calls made between two pages for the next one. Calls made while
 * consent is denied, or while the recorder sleeps, wait in the same way.
 */
const createQueue = (recorder: Recorder) => {
  const waiting: ClarityCommand[] = [];
  let closed = false;
  recorder.onStart = () => {
    while (recorder.active && waiting.length) {
      const [command] = waiting.splice(0, 1);
      if (command) {
        perform(recorder, command);
      }
    }
  };
  return {
    add(...commands: readonly ClarityCommand[]) {
      waiting.push(...commands);
    },
    close() {
      closed = true;
      waiting.length = 0;
    },
    /** Forget the calls at a withdrawal. A choice about storage still counts. */
    drop() {
      for (const command of waiting.splice(0)) {
        if (command[0] === "consent") {
          recorder.remember(statusFor(command[1] ?? true, StorageSource.Api));
        } else if (command[0] === "consentv2") {
          recorder.remember(command[1]);
        }
      }
    },
    run(command: ClarityCommand): Result {
      if (recorder.active || immediate.has(command[0])) {
        return perform(recorder, command);
      }
      if (closed) {
        return;
      }
      if (refusesStorage(command)) {
        recorder.clearStored();
      }
      waiting.push(command);
    },
  };
};

const state = (allowed: boolean) => (allowed ? "granted" : "denied");

/** Record heatmaps, sessions and page insights for one Clarity project. */
export const createClarity = (options: ClarityOptions) => {
  if (!options.projectId) {
    throw new TypeError("Expected a Clarity project ID");
  }
  const settings = projectSettings(options);
  const recorder = new Recorder();
  let granted = false;
  let disposed = false;
  const queue = createQueue(recorder);
  queue.add(...tagCommands(recorder, options.advertisingSync ?? true));
  const consent = (allowed: boolean) => {
    if (disposed || (allowed && granted)) {
      return;
    }
    if (granted) {
      queue.drop();
    }
    granted = allowed;
    if (allowed) {
      recorder.start(settings);
    } else {
      recorder.withdraw();
    }
  };
  const send = (...command: ClarityCommand) => {
    void queue.run(command);
  };
  // Starting without consent only waits. A refusal deletes what is stored.
  if (options.consent ?? true) {
    consent(true);
  }
  return {
    consent,
    dispose() {
      disposed = true;
      queue.close();
      recorder.dispose();
    },
    event: (name: string, value?: string) => send("event", name, value),
    /** Upload the events recorded so far. */
    flush: async () => {
      await recorder.flush();
    },
    /** Name the visitor. The ID is hashed and the hint is masked before upload. */
    identify: (
      user: string,
      session?: string,
      page?: string,
      name?: string
    ) => {
      if (recorder.active) {
        return recorder.identify(user, session, page, name);
      }
      send("identify", user, session, page, name);
      return describeUser(user, session, page, name);
    },
    metadata: (receive: MetadataCallback, choices?: MetadataOptions) =>
      recorder.metadata(receive, choices),
    pause: () => send("pause"),
    resume: () => send("resume"),
    set: (name: string, value: string | readonly string[]) =>
      send("set", name, value),
    /** Receive the smart signals that Clarity detects. */
    signals: (receive: (signal: string) => void) => recorder.signals(receive),
    /** Allow or refuse cookies for ads and analytics. Recording continues without them. */
    storage: ({ ads, analytics }: { ads?: boolean; analytics?: boolean }) => {
      const choice: StorageChoice = {};
      if (ads !== undefined) {
        choice.ad_Storage = state(ads);
      }
      if (analytics !== undefined) {
        choice.analytics_Storage = state(analytics);
      }
      send("consentv2", choice);
    },
    /** Ask Clarity to keep the full recording of this session. */
    upgrade: (reason: string) => send("upgrade", reason),
  };
};
export type Clarity = ReturnType<typeof createClarity>;

const installGlobal = (host: Globals, options: InstallOptions) => {
  if (host.clarity?.v || host.clarity?.t) {
    throw new Error("Clarity is already installed");
  }
  let granted = options.consent ?? true;
  let first: Partial<ClaritySettings> | undefined;
  let disposed = false;
  const recorder = new Recorder();
  const queue = createQueue(recorder);
  const call = (...command: ClarityCommand): Result => {
    if (command[0] === "start") {
      first = { ...first, ...command[1] };
      if (granted) {
        recorder.start(command[1]);
      }
      return;
    }
    return queue.run(command);
  };
  const live: ClarityFunction = Object.assign(call, { v: version });
  const queued = Array.from(
    host.clarity?.q ?? [],
    // SAFETY: perform ignores unknown names, and each command checks its values.
    (entry) => [...entry] as ClarityCommand
  );
  const restore = exposeGlobal(host, "clarity", live);
  if (options.projectId) {
    first = projectSettings(options);
  }
  for (const command of queued) {
    if (command[0] === "start") {
      first = { ...first, ...command[1] };
    }
  }
  let commands = options.projectId
    ? tagCommands(recorder, options.advertisingSync ?? true)
    : [];
  const begin = () => {
    if (first) {
      queue.add(...commands);
      commands = [];
      recorder.start(first);
    }
  };
  if (granted) {
    if (options.projectId) {
      queue.add(...queued.filter(([name]) => name !== "start"));
      begin();
    } else {
      // Without a tag, Clarity ignores events that come before the start command.
      for (const command of queued) {
        perform(recorder, command);
      }
    }
  } else {
    for (const command of queued) {
      call(...command);
    }
  }
  return {
    consent(allowed: boolean) {
      if (disposed || (allowed && granted)) {
        return;
      }
      if (granted) {
        queue.drop();
      }
      granted = allowed;
      if (allowed) {
        begin();
      } else {
        recorder.withdraw();
      }
    },
    dispose() {
      disposed = true;
      granted = false;
      queue.close();
      recorder.dispose();
      restore();
    },
    flush: async () => {
      await recorder.flush();
    },
  };
};
const installations = createRegistry<
  Globals,
  ReturnType<typeof installGlobal>
>();

/**
 * Replace the clarity queue. Pass the project ID to replace the script at
 * clarity.ms/tag, or keep a start command in the queue.
 */
export const installClarity = (options: InstallOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () => installGlobal(host, options));
};
