import type { Client } from "./client.js";
import { names, nameSource } from "./names.js";
import type { Integration } from "./options.js";
import type { Span } from "./quiet-span.js";
import type { ReplayCanvas } from "./replay-canvas.js";
import { ReplayEngine } from "./replay-engine.js";
import type { RecordingMode } from "./replay-engine.js";
import { connectReplay } from "./replay-listeners.js";
import { readReplayOptions } from "./replay-options.js";
import type { ReplayOptions } from "./replay-options.js";
import { rememberRequestBodies } from "./request-body.js";

/** The replay of the current client. */
export interface Replay extends Integration {
  /** Record everything from now on. */
  start: () => void;
  /** Keep the last minute until an error or a call to flush. */
  startBuffering: () => void;
  /** Stop and, by default in session mode, send the rest. */
  stop: (options?: { flush?: boolean }) => Promise<void>;
  /** Send what is recorded. A replay that is not running starts instead. */
  flush: (options?: { continueRecording?: boolean }) => Promise<void>;
  getReplayId: (onlyIfSampled?: boolean) => string | undefined;
  getRecordingMode: () => RecordingMode | undefined;
}

const routeOf = (span: Span | undefined) => {
  if (!span) {
    return;
  }
  const { attributes, name } = span.root.getSpanJSON();
  const source = attributes[nameSource];
  return source === "route" || source === "custom" ? name : undefined;
};

/** Record sessions, either all of them or the last minute before an error. */
export const replayIntegration = (options: ReplayOptions = {}): Replay => {
  let engine: ReplayEngine | undefined;
  const connect = (client: Client) => {
    const { hub } = client;
    if (hub.replay && !hub.replay.closed) {
      engine = hub.replay;
      return;
    }
    if (options.attachRawBodyFromRequest) {
      hub.onDispose(rememberRequestBodies());
    }
    let last: Span | undefined;
    // SAFETY: Only replayCanvasIntegration uses this name.
    const canvas = client.getIntegrationByName("ReplayCanvas") as
      | ReplayCanvas
      | undefined;
    // A picture of a canvas cannot be masked.
    const canvasAllowed = !client.getOptions()._maskReplay;
    if (!canvasAllowed) {
      canvas?.connect();
    }
    engine = new ReplayEngine(
      client,
      readReplayOptions(options, client.getOptions()),
      canvasAllowed ? canvas : undefined,
      () => routeOf(last ?? hub.scope.span)
    );
    hub.replay = engine;
    const remember = (span: Span) => {
      last = span;
    };
    client.on("spanStart", remember);
    client.on("spanEnd", remember);
    connectReplay(client, engine);
    engine.sample();
  };
  const running = () => (engine?.enabled ? engine : undefined);
  const replay: Replay = {
    afterAllSetup(client) {
      // Each client gets a recording of its own, also after consent returns.
      if (client.hub.client === client) {
        connect(client);
      }
    },
    async flush({ continueRecording } = {}) {
      if (running()) {
        await engine?.send(continueRecording);
      } else {
        engine?.start();
      }
    },
    getRecordingMode: () => running()?.mode,
    getReplayId: (onlyIfSampled = false) =>
      onlyIfSampled ? running()?.sampledId : running()?.id,
    name: "Replay",
    processSpan(span) {
      const id = replay.getReplayId(true);
      if (id) {
        span.attributes[names.replayId] ??= id;
        if (replay.getRecordingMode() === "buffer") {
          span.attributes["sentry._internal.replay_is_buffering"] ??= true;
        }
      }
    },
    start: () => engine?.start(),
    startBuffering: () => engine?.startBuffering(),
    async stop({ flush } = {}) {
      await engine?.stop("manual", flush ?? engine.mode === "session");
    },
  };
  return replay;
};

/** Only replayIntegration makes an integration with this member. */
const isReplay = (integration: Integration): integration is Replay =>
  "startBuffering" in integration;
/** The replay integration of a client, if it has one. */
export const replayFrom = (client: Client | undefined) => {
  const integration = client?.getIntegrationByName("Replay");
  return integration && isReplay(integration) ? integration : undefined;
};
