import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { EventDraft, PlayerDetails } from "./extension.js";
import { createRequest } from "./requests.js";
import type { ConfigOverrides } from "./requests.js";
import type { Runtime } from "./runtime.js";

export const mediaEvents = [
  "pauseStart",
  "play",
  "bufferStart",
  "adStart",
  "adBreakStart",
  "sessionEnd",
  "sessionStart",
  "sessionComplete",
  "ping",
  "adBreakComplete",
  "adComplete",
  "adSkip",
  "bitrateChange",
  "chapterComplete",
  "chapterSkip",
  "chapterStart",
  "error",
  "statesUpdate",
].map((name) => `media.${name}`);

export interface MediaXdm extends Fields {
  eventType?: string;
  mediaCollection?: Fields;
}
export interface MediaSessionOptions {
  edgeConfigOverrides?: ConfigOverrides;
  /** Called for each event of the player, so that it reports its position. */
  getPlayerDetails?: PlayerDetails;
  playerId?: string;
  xdm: MediaXdm;
}
export interface MediaEventOptions {
  playerId?: string;
  xdm: MediaXdm;
}

type Phase = "ad" | "completed" | "main";
interface Session {
  getPlayerDetails?: PlayerDetails | undefined;
  phase: Phase;
  started: Promise<Fields>;
  stopPing?: () => void;
}

const adEvents = new Set(["adStart", "adBreakStart", "adSkip", "adComplete"]);
const mainEvents = new Set([
  "adBreakComplete",
  "chapterComplete",
  "chapterSkip",
  "chapterStart",
  "sessionStart",
]);
const phaseAfter = (action: string, current: Phase): Phase => {
  if (adEvents.has(action)) {
    return "ad";
  }
  return mainEvents.has(action) ? "main" : current;
};
const wholeNumber = (value: Value) => {
  const parsed = Math.trunc(Number(value ?? Number.NaN));
  return Number.isNaN(parsed) ? undefined : parsed;
};

const detailsOf = (
  playerId: string | undefined,
  getPlayerDetails: PlayerDetails | undefined,
  sessionID?: Value
): Fields => {
  if (!playerId || !getPlayerDetails) {
    return {};
  }
  const { playhead, qoeDataDetails } = getPlayerDetails({ playerId });
  return {
    mediaCollection: {
      playhead: wholeNumber(playhead),
      qoeDataDetails,
      sessionID,
    },
  };
};

/** Measure players: one session for each, with a ping while it is open. */
export const createMedia = (runtime: Runtime, legacy: boolean) => {
  const { background, config, consent, edge, signal } = runtime;
  const settings = config.streamingMedia;
  const sessions = new Map<string | undefined, Session>();
  const required = () => {
    if (!settings) {
      throw new Error("Streaming media is not configured.");
    }
    return settings;
  };
  const player = {
    schedule(playerId: string, phase: Phase, seconds: number) {
      const session = sessions.get(playerId);
      if (session) {
        session.stopPing?.();
        session.phase = phase;
        session.stopPing = later(signal, seconds * 1000, () =>
          background("media ping", async () => {
            await player.send({ playerId, xdm: { eventType: "media.ping" } });
          })
        );
      }
    },
    async send({ playerId, xdm }: MediaEventOptions) {
      const { adPingInterval, mainPingInterval, playerName } = required();
      const eventType = String(xdm.eventType);
      const action = eventType.split(".")[1] ?? "";
      const event = runtime.createEvent();
      event.setXdm({ ...xdm, timestamp: new Date().toISOString() });
      if (action === "adStart") {
        const details = fieldsOf(xdm.mediaCollection?.["advertisingDetails"]);
        event.mergeXdm({
          mediaCollection: {
            advertisingDetails: {
              playerName: details["playerName"] || playerName,
            },
          },
        });
      }
      const session = sessions.get(playerId);
      const opened = await session?.started;
      const sessionId = opened?.["sessionId"];
      if (!session || !sessionId) {
        throw new Error(
          `Failed to trigger media event: ${eventType}. Session ID is not available for playerId: ${playerId}.`
        );
      }
      event.mergeXdm(detailsOf(playerId, session.getPlayerDetails, sessionId));
      const phase = phaseAfter(action, session.phase);
      event.finalize();
      await consent.granted();
      await edge.send(
        createRequest({ action, events: [event], subPath: "/va" })
      );
      if (!playerId) {
        return {};
      }
      if (action === "sessionComplete" || action === "sessionEnd") {
        session.stopPing?.();
        session.phase = "completed";
      } else if (phase !== "completed") {
        player.schedule(
          playerId,
          phase,
          phase === "ad" ? adPingInterval : mainPingInterval
        );
      }
      return {};
    },
  };
  return {
    /** Read the ID of the session that a response opens. */
    event({ media, onResponse }: EventDraft) {
      if (!media || media.legacy !== legacy) {
        return;
      }
      onResponse((response) => {
        const [opened] = response.payloads("media-analytics:new-session");
        const sessionId = textOf(opened?.["sessionId"]);
        if (!sessionId?.trim()) {
          return {};
        }
        const { getPlayerDetails, playerId } = media;
        if (playerId && getPlayerDetails) {
          player.schedule(playerId, "main", required().mainPingInterval);
        }
        return { sessionId };
      });
    },
    send: player.send,
    async start(options: MediaSessionOptions): Promise<Fields> {
      const { appVersion, channel, playerName } = required();
      const { edgeConfigOverrides, getPlayerDetails, playerId, xdm } = options;
      const details = fieldsOf(xdm.mediaCollection?.["sessionDetails"]);
      const event = runtime.createEvent();
      event.setXdm(xdm);
      event.mergeXdm({
        eventType: "media.sessionStart",
        mediaCollection: {
          sessionDetails: {
            appVersion: details["appVersion"] || appVersion,
            channel: details["channel"] || channel,
            playerName: details["playerName"] || playerName,
          },
        },
      });
      event.mergeXdm(detailsOf(playerId, getPlayerDetails));
      const open = async () => {
        const result = await runtime.sendEvent(event, {
          media: { getPlayerDetails, legacy, playerId },
          overrides: edgeConfigOverrides,
        });
        // SAFETY: Results of events hold only data from the service.
        return { ...result } as Fields;
      };
      const started = open();
      sessions.set(playerId, { getPlayerDetails, phase: "main", started });
      return await started;
    },
  };
};
export type Media = ReturnType<typeof createMedia>;
