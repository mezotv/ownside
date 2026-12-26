import type { CanvasSettings } from "@ownside/replay/canvas";
import { consolePlugin } from "@ownside/replay/console-plugin";
import type { InputKind } from "@ownside/replay/privacy";
import type { RecordOptions, RecorderPlugin } from "@ownside/replay/record";

import type { Engine } from "./engine.js";
import type { Config, SessionRecordingOptions } from "./options.js";
import { networkCapture } from "./replay-network.js";
import { payloadRule, requestMask } from "./replay-privacy.js";
import type { ReplaySettings } from "./replay-settings.js";
import {
  clamp,
  isFlag,
  isRecord,
  isText,
  leadingNumber,
  numberOf,
  textOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

/** Names of hidden fields that protect the site's own requests. */
const guardNames = [
  "csrf",
  "xsrf",
  "token",
  "nonce",
  "antiforgery",
  "anti-forgery",
  "anti_forgery",
  "form_key",
  "form_build_id",
  "sesskey",
  "__viewstate",
  "__eventvalidation",
];
const guardFields = guardNames
  .flatMap((name) => [
    `input[type="hidden" i][name*="${name}" i]`,
    `input[type="hidden" i][id*="${name}" i]`,
  ])
  .join(",");

type Given = SessionRecordingOptions["recordBody"];
type Configured = Partial<Omit<RecordOptions, "emit" | "plugins">>;

const localHosts = new Set(["localhost", "127.0.0.1"]);
const passwords: Partial<Record<InputKind, boolean>> = { password: true };

/** Choices on the page win over the project's masking settings. */
const maskingOf = (
  { session_recording: page }: Config,
  { masking = {} }: ReplaySettings
): Configured => {
  const inputs = page.maskAllInputs ?? masking.maskAllInputs;
  const text = page.maskTextSelector ?? textOf(masking.maskTextSelector);
  const block = page.blockSelector ?? textOf(masking.blockSelector);
  const attributes =
    page.maskAllElementAttributes ?? masking.maskAllElementAttributes === true;
  const masked: Configured = { maskAllInputs: inputs !== false };
  if (masked.maskAllInputs) {
    // What a visitor types into an editor is as private as an input.
    masked.keepMaskedSelector =
      '[contenteditable]:not([contenteditable="false" i])';
  }
  if (text) {
    masked.maskTextSelector = text;
  }
  if (block) {
    masked.blockSelector = block;
  }
  const { maskAttributeFn: custom } = page;
  if (attributes) {
    masked.maskAttributeFn = (name, value) =>
      name.startsWith("rr_") ? value : "*".repeat(value.length);
  } else if (custom) {
    masked.maskAttributeFn = custom;
  }
  return masked;
};

const canvasOf = (
  { session_recording: recording }: Config,
  { canvas }: ReplaySettings
): Configured => {
  const { canvasCapture = {}, captureCanvas: page = {} } = recording;
  if (!(page.recordCanvas ?? canvas.enabled)) {
    return {};
  }
  const quality = leadingNumber(
    String(page.canvasQuality ?? canvas.quality ?? 0.4)
  );
  const settings: CanvasSettings = {
    fps: clamp(page.canvasFps ?? numberOf(canvas.fps) ?? 4, 0, 12),
    quality: clamp(Number.isNaN(quality) ? 0.4 : quality, 0, 1),
    scale: clamp(canvasCapture.resolutionScale ?? 1, 0.1, 1),
    type: "image/webp",
  };
  const { maskRegionsFn: regions } = canvasCapture;
  if (regions) {
    settings.regions = (element) => {
      try {
        return regions(element) ?? null;
      } catch {
        return null;
      }
    };
  }
  return { canvas: settings, canvasPictures: !regions, recordCanvas: true };
};

/** The page can turn a payload off, or replace the project's choice. */
const pick = (page: Given, project: Value) => {
  if (page === false) {
    return;
  }
  // SAFETY: A choice holds only flags and lists of text.
  return payloadRule((page || project) as Value);
};
const timingOf = (value: Value) =>
  isRecord(value) ? value.network_timing : value;
const networkOf = (
  { config, log, router }: Engine,
  { network }: ReplaySettings
): RecorderPlugin[] => {
  const {
    maskCapturedNetworkRequestFn: mask,
    maskNetworkRequestFn: rename,
    recordBody,
    recordHeaders,
  } = config.session_recording;
  if (mask && rename) {
    log.warn(
      "maskNetworkRequestFn is ignored, because maskCapturedNetworkRequestFn is set"
    );
  }
  const headers = pick(recordHeaders, network.recordHeaders);
  const bodies = pick(recordBody, network.recordBody);
  // SAFETY: The performance option holds only flags, numbers and text.
  const page = timingOf(config.capture_performance as Value);
  const timing = Boolean(
    isFlag(page) ? page : timingOf(network.capturePerformance)
  );
  return (headers || bodies || timing) && !localHosts.has(location.hostname)
    ? [networkCapture({ bodies, config, headers, router, timing })]
    : [];
};

export const recordingOptions = (
  engine: Engine,
  settings: ReplaySettings
): Configured & { plugins: RecorderPlugin[] } => {
  const { config } = engine;
  const { session_recording: page } = config;
  const plugins = networkOf(engine, settings);
  if (config.enable_recording_console_log ?? settings.consoleLogs) {
    plugins.unshift(consolePlugin());
  }
  const options: Configured & { plugins: RecorderPlugin[] } = {
    blockClass: page.blockClass ?? "ph-no-capture",
    collectFonts: page.collectFonts ?? false,
    ignoreClass: page.ignoreClass ?? "ph-ignore-input",
    inlineStylesheet: page.inlineStylesheet ?? true,
    maskInputOptions: { ...passwords, ...page.maskInputOptions },
    maskInputSelector: guardFields,
    maskTextClass: page.maskTextClass ?? "ph-mask",
    // The player can unpack deeper pages when their snapshots are compressed.
    maxDepth: page.compress_events === false ? 50 : 100,
    plugins,
    recordAfter: "DOMContentLoaded",
    ...maskingOf(config, settings),
    ...canvasOf(config, settings),
  };
  const {
    captureJsonLd,
    maskInputFn,
    maskTextFn,
    sampling,
    selectMaskingFn: choose,
    slimDOMOptions: slim,
  } = page;
  if (maskInputFn) {
    options.maskInputFn = (text, element) =>
      maskInputFn(text, element instanceof HTMLElement ? element : undefined);
  }
  if (choose) {
    options.maskSelectFn = (element) => choose(element) !== "unmasked";
  }
  if (maskTextFn) {
    options.maskTextFn = (text, element) =>
      maskTextFn(text, element instanceof HTMLElement ? element : null);
  }
  if (sampling) {
    options.sampling = sampling;
  }
  if (slim) {
    options.slimDOM = slim === "all" ? true : slim;
  }
  if (captureJsonLd && options.slimDOM !== true) {
    options.slimDOM = { ...(options.slimDOM || undefined), script: true };
  }
  return options;
};

/** Name the options as rrweb does, for the note that opens a recording. */
export const describeOptions = (
  { session_recording: page }: Config,
  { plugins: _plugins, ...options }: ReturnType<typeof recordingOptions>
): Properties => {
  const {
    blockSelector,
    canvas,
    maskTextSelector,
    recordCanvas,
    sampling,
    slimDOM,
  } = options;
  return {
    blockClass: String(options.blockClass),
    blockSelector,
    collectFonts: options.collectFonts,
    ignoreClass: String(options.ignoreClass),
    inlineStylesheet: options.inlineStylesheet,
    maskAllElementAttributes: page.maskAllElementAttributes ?? false,
    maskAllInputs: options.maskAllInputs,
    maskInputOptions: { ...options.maskInputOptions },
    maskTextClass: String(options.maskTextClass),
    maskTextSelector,
    recordCanvas,
    recordCrossOriginIframes: page.recordCrossOriginIframes ?? false,
    sampling: (sampling || canvas) && {
      ...sampling,
      ...(canvas && { canvas: canvas.fps }),
    },
    slimDOMOptions: slimDOM === true ? "all" : { ...slimDOM },
    ...(canvas && {
      canvasMasking: {},
      canvasResolutionScale: canvas.scale,
      dataURLOptions: { quality: canvas.quality, type: canvas.type },
    }),
  };
};

/** Clean an address that the recording mentions. */
export const replayUrl = (
  { config }: Engine,
  url: string
): string | undefined => {
  const mask = requestMask(config.session_recording);
  if (!mask) {
    return url;
  }
  const masked = mask({ entryType: "", name: url });
  return isText(masked?.name) ? masked.name : undefined;
};
