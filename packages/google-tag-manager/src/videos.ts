import { observeYouTube } from "@ownside/core/youtube";
import type { VideoStatus } from "@ownside/core/youtube";

import { describeElement } from "./elements.js";
import type { Listener } from "./listener.js";
import { givenText, isTrue } from "./values.js";

const numbersOf = (text: string) =>
  text
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "" && Number.isFinite(Number(value)))
    .map(Number);

/** Report what the YouTube players of the page do. */
export const listenForVideos: Listener =
  ({ push, signal }) =>
  (trigger, settings) => {
    const wanted = new Set<VideoStatus>();
    if (isTrue(settings.captureStart)) {
      wanted.add("start");
    }
    if (isTrue(settings.captureComplete)) {
      wanted.add("complete");
    }
    if (isTrue(settings.capturePause)) {
      wanted.add("pause").add("seek").add("buffering");
    }
    const isTimed = settings.radioButtonGroup1 === "TIME_IN_SECONDS";
    const progress = numbersOf(
      givenText(
        isTimed
          ? settings.progressThresholdsTimeInSeconds
          : settings.progressThresholdsPercent
      )
    );
    const hasProgress = isTrue(settings.captureProgress);
    if (hasProgress) {
      wanted.add("progress");
    }
    observeYouTube(
      signal,
      {
        enableApi: isTrue(settings.fixMissingApi),
        ...(hasProgress &&
          (isTimed ? { seconds: progress } : { percentages: progress })),
      },
      (report) => {
        if (!wanted.has(report.status)) {
          return;
        }
        push({
          ...describeElement("gtm.video", report.frame, [trigger]),
          "gtm.videoCurrentTime": report.currentTime,
          "gtm.videoDuration": report.duration,
          "gtm.videoElapsedTime": report.elapsed,
          "gtm.videoPercent": report.percent,
          "gtm.videoProvider": "youtube",
          "gtm.videoStatus": report.status,
          "gtm.videoTitle": report.title,
          "gtm.videoUrl": report.url,
          "gtm.videoVisible": report.visible,
        });
      }
    );
  };
