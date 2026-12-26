import type { Integration } from "./options.js";

export interface ReplayCanvasOptions {
  quality?: "high" | "low" | "medium";
  /** Record a canvas only when the page calls `snapshot`. */
  enableManualSnapshot?: boolean;
  /** Largest width and height to send. Neither can exceed 1280. */
  maxCanvasSize?: [number, number];
}
export interface ReplayCanvasSettings {
  fps: number;
  manual: boolean;
  maxSize: [number, number];
  quality: number;
  type: string;
}
export interface ReplayCanvas extends Integration {
  getOptions: () => ReplayCanvasSettings;
  /** Record the current picture of one canvas. */
  snapshot: (
    canvas: HTMLCanvasElement,
    options?: { skipRequestAnimationFrame?: boolean }
  ) => Promise<void>;
  /** Receives the function that captures into the running recording, if it may. */
  connect: (capture?: (canvas: HTMLCanvasElement) => void) => void;
}

const largest = 1280;
const qualities = {
  high: { fps: 4, quality: 0.5 },
  low: { fps: 1, quality: 0.25 },
  medium: { fps: 2, quality: 0.4 },
};

/** Add the contents of canvases to session replays. */
export const replayCanvasIntegration = (
  options: ReplayCanvasOptions = {}
): ReplayCanvas => {
  const [width, height] = options.maxCanvasSize ?? [largest, largest];
  const { fps, quality } =
    qualities[options.quality ?? "medium"] ?? qualities.medium;
  const settings: ReplayCanvasSettings = {
    fps,
    manual: options.enableManualSnapshot ?? false,
    maxSize: [
      Math.min(width || largest, largest),
      Math.min(height || largest, largest),
    ],
    quality,
    type: "image/webp",
  };
  let capture: ((canvas: HTMLCanvasElement) => void) | undefined;
  let last = Number.NEGATIVE_INFINITY;
  const { promise: connected, resolve } = Promise.withResolvers<boolean>();
  const take = (canvas: HTMLCanvasElement) => {
    const now = performance.now();
    if (now - last >= 1000 / fps) {
      last = now;
      capture?.(canvas);
    }
  };
  return {
    connect(next) {
      capture = next;
      resolve(true);
    },
    getOptions: () => settings,
    name: "ReplayCanvas",
    async snapshot(canvas, { skipRequestAnimationFrame } = {}) {
      await connected;
      if (skipRequestAnimationFrame) {
        take(canvas);
      } else {
        requestAnimationFrame(() => take(canvas));
      }
    },
  };
};
