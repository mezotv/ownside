import { later } from "@ownside/core/client";
import { fieldsOf, isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { encodeQuery, isEmpty } from "./encoding.js";
import { previewToken } from "./environment.js";
import type { Logger } from "./logger.js";
import { Recorder, hasEarlierRecording } from "./recorder.js";
import type { RecordingHost } from "./recording.js";
import { eventMatchesCriteria } from "./targeting.js";

export interface ReplayHost extends Omit<RecordingHost, "frames"> {
  readonly logger: Logger;
  readonly signal: AbortSignal;
  identify: (distinctId: string) => void;
}
const originsOf = (addresses: string[], logger: Logger) =>
  addresses.flatMap((address) => {
    try {
      const { origin } = new URL(address);
      if (origin !== "null") {
        return [origin];
      }
      logger.critical(`${address} has an opaque origin. Skipping this entry.`);
    } catch {
      logger.critical(`${address} is not a valid origin. Skipping this entry.`);
    }
    return [];
  });
const messageOf = ({ data }: MessageEvent<Value>) => fieldsOf(data);

/** Decide when session replay runs, and share the replay ID with allowed frames. */
export class Replays {
  recorder: Recorder | null = null;
  readonly #host: ReplayHost;
  #answers = false;
  #origins: string[] = [];
  #parentReplay: string | undefined;
  #waiting: AbortController | undefined;

  constructor(host: ReplayHost) {
    this.#host = host;
    host.signal.addEventListener("abort", () => {
      this.recorder?.dispose();
      this.recorder = null;
    });
  }

  get replayId() {
    return this.#parentReplay ?? this.recorder?.replayId ?? null;
  }
  isHeatmap() {
    return this.replayId ? this.#host.config.record_heatmap_data : null;
  }
  properties(): Fields {
    const { replayId } = this;
    return replayId ? { $mp_replay_id: replayId } : {};
  }
  address() {
    const { replayId } = this;
    if (!replayId) {
      return null;
    }
    const { config, property } = this.#host;
    const query = [
      encodeQuery({ replay_id: replayId }),
      encodeQuery({
        distinct_id: property("distinct_id"),
        token: config.token,
      }),
    ].join("&");
    return `https://mixpanel.com/projects/replay-redirect?${query}`;
  }

  /** Start recording for a share of the visitors, or continue an earlier recording. */
  async start(force = false, percentage?: number) {
    const { config, consent, logger } = this.#host;
    if (!consent.canStore || previewToken()) {
      return;
    }
    const origins = originsOf(config.record_allowed_iframe_origins, logger);
    this.#origins = origins;
    if (origins.length > 0) {
      this.#answerFrames(origins);
      if (window.parent !== window) {
        this.#askParent(origins);
        return;
      }
    }
    const share = percentage ?? config.record_sessions_percent;
    if (force || (share > 0 && Math.random() * 100 <= share)) {
      await this.#resume(true);
    } else if (await this.#hasEarlier()) {
      await this.#resume(false);
    }
  }
  async #hasEarlier() {
    const { consent, logger } = this.#host;
    if (!consent.canPersist) {
      return false;
    }
    try {
      return await hasEarlierRecording(this.#host.tabId());
    } catch (error) {
      logger.error("Error checking recording registry", String(error));
      return false;
    }
  }
  async #resume(startNew: boolean) {
    if (!this.#host.consent.canStore || this.#host.signal.aborted) {
      return;
    }
    this.recorder ??= new Recorder(this.#recordingHost());
    await this.recorder.resumeRecording(startNew);
  }

  #recordingHost(): RecordingHost {
    const { config, consent, endpoint, property, report, tabId } = this.#host;
    const frames = () => ({
      isInside: this.#parentReplay !== undefined,
      origins: this.#origins,
    });
    return { config, consent, endpoint, frames, property, report, tabId };
  }

  async stop(rest?: "forget") {
    await this.recorder?.stopRecording(rest);
  }
  async pause() {
    await this.recorder?.pauseRecording();
  }
  async resume() {
    if (!this.#host.signal.aborted) {
      await this.recorder?.resumeRecording();
    }
  }

  /** Start recording when a tracked event matches a trigger. */
  onEvent(event: string, properties: Fields) {
    const trigger = this.#host.config.recording_event_triggers[event];
    if (this.recorder?.isRecording() || !isNumber(trigger?.percentage)) {
      return;
    }
    const filters = trigger.property_filters;
    const { error, matches } =
      filters && !isEmpty(filters)
        ? eventMatchesCriteria(event, properties, {
            event_name: event,
            property_filters: filters,
          })
        : { matches: true };
    if (error) {
      this.#host.logger.critical(`Invalid recording trigger: ${error}`);
    } else if (matches) {
      this.start(false, trigger.percentage);
    }
  }

  #answerFrames(origins: string[]) {
    if (this.#answers) {
      return;
    }
    this.#answers = true;
    const { token } = this.#host.config;
    window.addEventListener(
      "message",
      (event: MessageEvent<Value>) => {
        const message = isFields(event.data) ? messageOf(event) : {};
        const { replayId } = this;
        if (
          origins.includes(event.origin) &&
          message.type === "mp_iframe_handshake_request" &&
          message.token === token &&
          replayId
        ) {
          event.source?.postMessage(
            {
              distinctId: this.#host.property("distinct_id"),
              replayId,
              token,
              type: "mp_iframe_handshake_response",
            },
            { targetOrigin: event.origin }
          );
        }
      },
      { signal: this.#host.signal }
    );
  }
  /** Ask the parent page for its replay ID, up to ten times. */
  #askParent(origins: string[]) {
    if (this.#waiting) {
      return;
    }
    const { signal } = this.#host;
    const { token } = this.#host.config;
    const waiting = new AbortController();
    this.#waiting = waiting;
    const lifetime = AbortSignal.any([signal, waiting.signal]);
    const ask = () => {
      for (const origin of origins) {
        window.parent.postMessage(
          { token, type: "mp_iframe_handshake_request" },
          origin
        );
      }
    };
    window.addEventListener(
      "message",
      (event: MessageEvent<Value>) => {
        const { distinctId, replayId, ...message } = messageOf(event);
        if (
          origins.includes(event.origin) &&
          message.type === "mp_iframe_handshake_response" &&
          message.token === token &&
          isText(replayId) &&
          replayId
        ) {
          waiting.abort();
          this.#waiting = undefined;
          this.#parentReplay = replayId;
          if (isText(distinctId) && distinctId) {
            this.#host.identify(distinctId);
          }
          this.#resume(true);
        }
      },
      { signal: lifetime }
    );
    let attempts = 0;
    let delay = 50;
    const repeat = () =>
      later(lifetime, delay, () => {
        attempts += 1;
        if (attempts < 10) {
          ask();
          delay *= 2;
          repeat();
        }
      });
    ask();
    repeat();
  }
}
