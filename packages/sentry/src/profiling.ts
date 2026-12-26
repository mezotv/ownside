import type { Client } from "./client.js";
import { hexId, timeOrigin } from "./clock.js";
import { envelopeOrigin } from "./envelope.js";
import type { EnvelopeHeaders } from "./envelope.js";
import { sdkName, sdkVersion } from "./names.js";
import { tracingEnabled } from "./options.js";
import type { Integration } from "./options.js";
import { debugIds } from "./prepare.js";
import type { Span } from "./quiet-span.js";

/** The result of the browser's JavaScript self-profiling API. */
export interface ProfilerTrace {
  frames: {
    name: string;
    line?: number;
    column?: number;
    resourceId?: number;
  }[];
  resources: string[];
  samples: { timestamp: number; stackId?: number }[];
  stacks: { frameId: number; parentId?: number }[];
}
interface Profiler {
  readonly stopped: boolean;
  stop: () => Promise<ProfilerTrace>;
}
declare global {
  interface Window {
    Profiler?: new (options: {
      sampleInterval: number;
      maxBufferSize: number;
    }) => Profiler;
  }
}

const sampleInterval = 10;
const maxBufferSize = 3000;
const chunkLength = 60_000;
const longestSpan = 300_000;
const thread = "0";

const frameList = (trace: ProfilerTrace, head: ProfilerTrace["stacks"][0]) => {
  const frames: number[] = [];
  let entry: typeof head | undefined = head;
  while (entry) {
    frames.push(entry.frameId);
    entry =
      entry.parentId === undefined ? undefined : trace.stacks[entry.parentId];
  }
  return frames;
};
const convert = (trace: ProfilerTrace) => ({
  frames: trace.frames.map(({ column, line, name, resourceId }) => ({
    abs_path:
      resourceId === undefined ? undefined : trace.resources[resourceId],
    colno: column,
    function: name,
    lineno: line,
  })),
  samples: trace.samples.map(({ stackId = 0, timestamp }) => ({
    stack_id: stackId,
    thread_id: thread,
    timestamp: (timeOrigin() + timestamp) / 1000,
  })),
  stacks: trace.stacks.map((head) => frameList(trace, head)),
  thread_metadata: { [thread]: { name: "main" } },
});

const describeChunk = (client: Client, trace: ProfilerTrace, id: string) => {
  const { environment = "production", release = "" } = client.getOptions();
  const sdk = client.getSdkMetadata()?.sdk;
  const known = debugIds(client.getOptions().stackParser);
  return {
    chunk_id: hexId(),
    client_sdk: {
      name: sdk?.name ?? sdkName,
      version: sdk?.version ?? sdkVersion,
    },
    debug_meta: {
      images: trace.resources.flatMap((file) => {
        const debugId = known.get(file);
        return debugId
          ? [{ code_file: file, debug_id: debugId, type: "sourcemap" }]
          : [];
      }),
    },
    environment,
    platform: "javascript",
    profile: convert(trace),
    profiler_id: id,
    release,
    version: "2",
  };
};
const sendChunk = (client: Client, trace: ProfilerTrace, id: string) => {
  const { frames, samples, stacks } = trace;
  if (frames.length === 0 || stacks.length === 0 || samples.length === 0) {
    return;
  }
  const headers: EnvelopeHeaders = {
    event_id: hexId(),
    ...envelopeOrigin(client.origin),
  };
  const chunk = describeChunk(client, trace, id);
  void client.sendEnvelope([
    headers,
    [[{ platform: "javascript", type: "profile_chunk" }, chunk]],
  ]);
};

const markThread = (span: Span) => {
  span.setAttributes({ "thread.id": thread, "thread.name": "main" });
};

/** Runs the browser's profiler and sends what it recorded once a minute. */
class PageProfiler {
  readonly #client: Client;
  readonly #id = hexId();
  readonly #trace: boolean;
  /** Decided once, so that a visitor is profiled completely or not at all. */
  readonly #sampled: boolean;
  readonly #open = new Map<string, ReturnType<typeof setTimeout>>();
  #profiler: Profiler | undefined;
  #running = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(client: Client) {
    this.#client = client;
    const { profileLifecycle, profileSessionSampleRate: rate = 0 } =
      client.getOptions();
    this.#trace = profileLifecycle === "trace";
    this.#sampled = rate > 0 && rate <= 1 && Math.random() <= rate;
    if (this.#trace) {
      client.on("spanStart", (span) => {
        if (span.root === span && span.isRecording()) {
          this.follow(span);
        }
      });
      client.on("spanEnd", (span) => this.#release(span.spanContext().spanId));
    }
    client.on("spanStart", (span) => this.#running && markThread(span));
    client.on("close", () => this.#dispose());
    client.hub.onDispose(() => this.#dispose());
  }

  start() {
    if (!this.#trace && this.#sampled && this.#client.enabled) {
      this.#begin();
    }
  }
  stop() {
    if (!this.#trace) {
      this.#end();
    }
  }
  /** Profile for as long as a root span is open. */
  follow(span: Span) {
    const { spanId } = span.spanContext();
    if (!this.#sampled || !this.#client.enabled || this.#open.has(spanId)) {
      return;
    }
    this.#open.set(
      spanId,
      setTimeout(() => this.#release(spanId), longestSpan)
    );
    if (this.#open.size === 1) {
      this.#begin();
    }
    if (this.#running) {
      markThread(span);
    }
  }
  #release(spanId: string) {
    const timer = this.#open.get(spanId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#open.delete(spanId);
      if (this.#open.size === 0) {
        this.#end();
      }
    }
  }

  #setContext(id?: string) {
    this.#client.hub.globalScope.setContext(
      "profile",
      id === undefined ? {} : { profiler_id: id }
    );
  }
  #begin() {
    if (this.#running) {
      return;
    }
    this.#running = true;
    this.#setContext(this.#id);
    this.#record();
  }
  #record() {
    const { Profiler } = window;
    try {
      this.#profiler =
        Profiler && new Profiler({ maxBufferSize, sampleInterval });
    } catch {
      // The page needs the "Document-Policy: js-profiling" response header.
      this.#profiler = undefined;
    }
    if (!this.#profiler) {
      this.#running = false;
      this.#setContext();
      return;
    }
    this.#timer = setTimeout(() => {
      void this.#collect();
      this.#record();
    }, chunkLength);
  }
  async #collect() {
    const profiler = this.#profiler;
    this.#profiler = undefined;
    if (!profiler) {
      return;
    }
    try {
      const trace = await profiler.stop();
      if (this.#client.enabled) {
        sendChunk(this.#client, trace, this.#id);
      }
    } catch {
      // The browser stopped the profiler, so there is nothing to send.
    }
  }
  #end() {
    if (!this.#running) {
      return;
    }
    this.#running = false;
    clearTimeout(this.#timer);
    void this.#collect();
    if (!this.#trace) {
      this.#setContext();
    }
  }
  async #stopProfiler() {
    try {
      await this.#profiler?.stop();
    } catch {
      // It had already stopped.
    }
  }
  #dispose() {
    this.#running = false;
    clearTimeout(this.#timer);
    for (const timer of this.#open.values()) {
      clearTimeout(timer);
    }
    this.#open.clear();
    void this.#stopProfiler();
    this.#profiler = undefined;
  }
}

/** Record which functions run, with the browser's own sampling profiler. */
export const browserProfilingIntegration = (): Integration => ({
  name: "BrowserProfiling",
  setup(client) {
    const options = client.getOptions();
    const { hub } = client;
    options.profileLifecycle ||= "manual";
    if (options.profileLifecycle === "trace" && !tracingEnabled(options)) {
      return;
    }
    const profiler = new PageProfiler(client);
    client.on("startUIProfiler", () => profiler.start());
    client.on("stopUIProfiler", () => profiler.stop());
    if (options.profileLifecycle === "trace") {
      const followActive = () => {
        const root = hub.scope.span?.root;
        if (root && !hub.signal.aborted) {
          profiler.follow(root);
        }
      };
      followActive();
      // The page load span can start in a later integration.
      setTimeout(followActive, 0);
    }
  },
});
