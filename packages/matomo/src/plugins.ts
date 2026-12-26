import { crashAnalytics } from "./crashes/crash-analytics.js";
import { abTesting } from "./experiments/ab-testing.js";
import { formAnalytics } from "./forms/form-analytics.js";
import type { Matomo } from "./matomo.js";
import { mediaAnalytics } from "./media/media-analytics.js";
import { heatmapSessionRecording } from "./recordings/heatmap-session-recording.js";

/** All plugins in Matomo Cloud's script, in its order. */
export const matomoPlugins: readonly ((matomo: Matomo) => void)[] = [
  mediaAnalytics,
  heatmapSessionRecording,
  formAnalytics,
  crashAnalytics,
  abTesting,
];
