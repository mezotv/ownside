import { Autocapture } from "./autocapture.js";
import { ChatLinks } from "./chat-links.js";
import type { PostHog } from "./client.js";
import { Conversations } from "./conversations.js";
import { DeadClickCapture } from "./dead-click-capture.js";
import type { Engine } from "./engine.js";
import { Exceptions } from "./exceptions.js";
import { Heatmaps } from "./heatmaps.js";
import { HistoryViews } from "./history.js";
import type { Feature } from "./host.js";
import { Logs } from "./logs.js";
import { Metrics } from "./metrics.js";
import { Replay } from "./replay.js";
import { SiteApps } from "./site-apps.js";
import { Surveys } from "./surveys.js";
import { TracingHeaders } from "./tracing-headers.js";
import { WebExperiments } from "./web-experiments.js";
import { WebVitals } from "./web-vitals.js";
import { WebMcp } from "./webmcp.js";

/** Create the automatic features in the order in which PostHog starts them. */
export const createFeatures = (engine: Engine, client: PostHog) => {
  const heatmaps = new Heatmaps(engine);
  engine.filters.push(heatmaps.filter);
  const exceptions = new Exceptions(engine);
  const logs = new Logs(engine, () => engine.flags.getFlags());
  const metrics = new Metrics(engine);
  engine.recordTiming = metrics.histogram.bind(metrics);
  const replay = new Replay(engine);
  const autocapture = new Autocapture(engine);
  const surveys = new Surveys(engine, engine.flags, autocapture);
  const conversations = new Conversations(engine, {
    isIdentified: () => engine.identified,
    replay: () =>
      client.get_session_replay_url({
        timestampLookBack: 30,
        withTimestamp: true,
      }),
  });
  const all: Feature[] = [
    new HistoryViews(engine),
    new TracingHeaders(engine),
    new SiteApps(engine, client),
    new ChatLinks(engine, () => ({
      person: client.personUrl,
      replay: client.get_session_replay_url(),
    })),
    replay,
    autocapture,
    surveys,
    logs,
    metrics,
    conversations,
    heatmaps,
    new WebVitals(engine),
    new DeadClickCapture(engine),
    new WebExperiments(engine, engine.flags),
    new WebMcp(engine, exceptions),
    exceptions,
  ];
  return { all, conversations, exceptions, logs, metrics, replay, surveys };
};
