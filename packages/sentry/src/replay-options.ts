import { holdsData, splitDeclarations } from "@ownside/replay/declarations";
import type { RecordOptions } from "@ownside/replay/record";

import type { SentryEvent } from "./events.js";
import { ownInterface } from "./feedback-elements.js";
import type { ClientOptions } from "./options.js";
import { warn } from "./patch.js";
import type { ReplayCanvasSettings } from "./replay-canvas.js";
import type { CustomReplayEvent } from "./replay-events.js";
import { sampleRateOf } from "./trace.js";

export interface ReplayExperiments {
  captureExceptions?: boolean;
  /** Take a new full snapshot at this interval in ms, but at most every six minutes. */
  continuousCheckout?: number;
  /** Leave out batches that change an element matching one of these selectors. */
  ignoreMutations?: string[];
  /** Join the recordings of frames from other origins. Each side names the other. */
  recordCrossOriginIframes?: boolean;
  traceInternals?: boolean;
}
export interface ReplayOptions {
  /** Mask all text. Defaults to true. */
  maskAllText?: boolean;
  /** Mask the value of every form control. Defaults to true. */
  maskAllInputs?: boolean;
  /** Replace images, video and other media with empty boxes. Defaults to true. */
  blockAllMedia?: boolean;
  /** Selectors whose text is masked. */
  mask?: string[];
  /** Selectors whose text stays readable. */
  unmask?: string[];
  /** Selectors that are replaced with an empty box. */
  block?: string[];
  unblock?: string[];
  /** Selectors of controls whose input events are not recorded. */
  ignore?: string[];
  maskAttributes?: string[];
  maskFn?: (text: string) => string;
  /** Keep one replay across page loads in the same tab. Defaults to true. */
  stickySession?: boolean;
  useCompression?: boolean;
  /** Accepted for compatibility. This package compresses without a worker. */
  workerUrl?: string;
  flushMinDelay?: number;
  flushMaxDelay?: number;
  minReplayDuration?: number;
  maxReplayDuration?: number;
  mutationBreadcrumbLimit?: number;
  mutationLimit?: number;
  slowClickTimeout?: number;
  slowClickIgnoreSelectors?: string[];
  /** Record headers and bodies of requests to these addresses. Defaults to none. */
  networkDetailAllowUrls?: (string | RegExp)[];
  networkDetailDenyUrls?: (string | RegExp)[];
  networkCaptureBodies?: boolean;
  networkRequestHeaders?: string[];
  networkResponseHeaders?: string[];
  /** Also read the body that was passed to a Request object. */
  attachRawBodyFromRequest?: boolean;
  /** In a frame: origins of the pages that may receive its recording. Defaults to none. */
  allowedParentOrigins?: string[];
  /** Around frames: origins whose recordings are accepted. Defaults to none. */
  allowedFrameOrigins?: string[];
  beforeAddRecordingEvent?: (
    event: CustomReplayEvent
  ) => CustomReplayEvent | null | undefined;
  beforeErrorSampling?: (event: SentryEvent) => boolean;
  onError?: (error: Error) => void;
  _experiments?: ReplayExperiments;
}
type Optional =
  | "beforeAddRecordingEvent"
  | "beforeErrorSampling"
  | "maskFn"
  | "onError"
  | "workerUrl";
export type ReplaySettings = Required<Omit<ReplayOptions, Optional>> &
  Pick<ReplayOptions, Optional> & {
    sessionSampleRate: number;
    errorSampleRate: number;
  };

const longestReplay = 3_600_000;
const longestMinimum = 50_000;
const defaultHeaders = ["content-length", "content-type", "accept"];
const lower = (names: string[] = []) => [
  ...defaultHeaders,
  ...names.map((name) => name.toLowerCase()),
];

/** What a visitor gets who did not allow personal data. */
const maskEverything = {
  blockAllMedia: true,
  maskAllInputs: true,
  maskAllText: true,
  networkDetailAllowUrls: [],
  unblock: [],
  unmask: [],
} satisfies ReplayOptions;

/** Fill in the defaults and the sample rates that Sentry.init received. */
export const readReplayOptions = (
  options: ReplayOptions,
  init: ClientOptions
): ReplaySettings => {
  const session = sampleRateOf(init.replaysSessionSampleRate);
  const error = sampleRateOf(init.replaysOnErrorSampleRate);
  if (session === undefined && error === undefined) {
    warn(
      "Replay is disabled because neither `replaysSessionSampleRate` nor `replaysOnErrorSampleRate` are set."
    );
  }
  return {
    _experiments: {},
    allowedFrameOrigins: [],
    allowedParentOrigins: [],
    attachRawBodyFromRequest: false,
    block: [],
    blockAllMedia: true,
    flushMaxDelay: 5500,
    flushMinDelay: 5000,
    ignore: [],
    mask: [],
    maskAllInputs: true,
    maskAllText: true,
    maskAttributes: ["title", "placeholder", "aria-label"],
    mutationBreadcrumbLimit: 750,
    mutationLimit: 10_000,
    networkCaptureBodies: true,
    networkDetailAllowUrls: [],
    networkDetailDenyUrls: [],
    slowClickIgnoreSelectors: [],
    slowClickTimeout: 7000,
    stickySession: true,
    unblock: [],
    unmask: [],
    useCompression: true,
    ...options,
    ...(init._maskReplay ? maskEverything : undefined),
    errorSampleRate: error ?? 0,
    maxReplayDuration: Math.min(
      options.maxReplayDuration ?? longestReplay,
      longestReplay
    ),
    minReplayDuration: Math.min(
      options.minReplayDuration ?? 4999,
      longestMinimum
    ),
    networkRequestHeaders: lower(options.networkRequestHeaders),
    networkResponseHeaders: lower(options.networkResponseHeaders),
    sessionSampleRate: session ?? 0,
  };
};

const media =
  'img,image,svg,video,object,picture,embed,map,audio,link[rel="icon"],link[rel="apple-touch-icon"]';
/** Controls that hold secrets stay masked whatever the page configures. */
const secret = `:is(input,select,textarea):is(${[
  "current-password",
  "new-password",
  "cc-number",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-csc",
]
  .map((name) => `[autocomplete~="${name}" i]`)
  .join(",")})`;
const buttons = 'input[type="submit"],input[type="button"]';
const choices = 'input[type="radio"],input[type="checkbox"]';

const hidden = (text: string) => text.replaceAll(/\S/gu, "*");
const comment = /\/\*[^]*?(?:\*\/|$)/gu;
/** Media that is blocked must not return as a background or inside any other style. */
export const isPicture = (property: string, value: string) =>
  property.trim().toLowerCase() === "background-image" ||
  holdsData(`:${value}`);
const withoutBackground = (style: string) => {
  const kept = splitDeclarations(style)
    .map((rule) => rule.replace(/;$/u, "").trim())
    .filter(
      (rule) =>
        rule &&
        !holdsData(rule) &&
        !/background-image\s*:/iu.test(rule.replaceAll(comment, ""))
    );
  return kept.join("; ") + (kept.length > 0 && style.endsWith(";") ? ";" : "");
};

export type PrivacyRules = Pick<
  RecordOptions,
  | "blockSelector"
  | "ignoreSelector"
  | "maskAllInputs"
  | "maskAllText"
  | "maskAttributeFn"
  | "maskInputFn"
  | "maskInputSelector"
  | "maskTextFn"
  | "maskTextSelector"
  | "unblockSelector"
  | "unmaskInputSelector"
  | "unmaskTextSelector"
>;
/** Translate Sentry's privacy options into the rules of the recorder. */
export const privacyRules = (settings: ReplaySettings): PrivacyRules => {
  const { maskAllInputs, maskAllText, maskAttributes, maskFn } = settings;
  const mask = [...settings.mask, ".sentry-mask", "[data-sentry-mask]"].join(
    ","
  );
  const unmask = settings.unmask.join(",");
  const unblock = settings.unblock.join(",");
  const readable = (element: Element) =>
    unmask !== "" && element.matches(unmask);
  const maskInputs = [
    secret,
    `:is(${mask})`,
    `:is(${mask}) *`,
    ...(maskAllInputs ? [choices] : []),
    ...(maskAllText ? [buttons] : []),
  ];
  const rules: PrivacyRules = {
    blockSelector: [
      ...settings.block,
      `[${ownInterface}]`,
      ".sentry-block",
      "[data-sentry-block]",
      "base",
      "iframe[srcdoc]:not([src])",
      ...(settings.blockAllMedia ? [media] : []),
    ].join(","),
    ignoreSelector: [
      ...settings.ignore,
      ".sentry-ignore",
      "[data-sentry-ignore]",
      'input[type="file"]',
    ].join(","),
    maskAllInputs,
    maskAllText,
    maskAttributeFn(name, value, element) {
      if (name === "style") {
        return settings.blockAllMedia ? withoutBackground(value) : value;
      }
      if (readable(element)) {
        return value;
      }
      const isOption =
        maskAllInputs && name === "value" && element.localName === "option";
      return isOption || maskAttributes.includes(name) ? hidden(value) : value;
    },
    maskInputFn: (value, element) =>
      element.matches(buttons)
        ? hidden(value)
        : "*".repeat((maskFn?.(value) ?? value).length),
    maskInputSelector: maskInputs.join(","),
    maskTextFn: (text, element) =>
      // The text of an option is what the visitor chose, so it counts as input.
      maskAllInputs && element?.localName === "option"
        ? "*".repeat((maskFn?.(text) ?? text).length)
        : (maskFn ?? hidden)(text),
    maskTextSelector: maskAllInputs ? `${mask},option` : mask,
    unblockSelector: unblock && `:is(${unblock}):not([${ownInterface}])`,
    unmaskTextSelector: unmask,
  };
  if (unmask) {
    const inner = `:is(${unmask}) :is(${mask})`;
    rules.unmaskInputSelector = `:is(:is(${unmask}),:is(${unmask}) *):not(${secret},${inner},${inner} *)`;
  }
  return rules;
};

const isAppleTouch = () =>
  /iPhone|iPad|iPod/iu.test(navigator.userAgent) ||
  (/Macintosh/iu.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export const recorderOptions = (
  settings: ReplaySettings,
  canvas: ReplayCanvasSettings | undefined
): Omit<RecordOptions, "emit"> => {
  const options: Omit<RecordOptions, "emit"> = {
    ...privacyRules(settings),
    collectFonts: true,
    inlineStylesheet: true,
    layout: "rrweb-alpha",
    sampling: { pointerEvents: true },
    slimDOM: true,
  };
  if (document.readyState === "loading") {
    options.recordAfter = "load";
  }
  if (isAppleTouch()) {
    // Following the pointer blocks scrolling on these devices.
    options.sampling = { mousemove: false, pointerEvents: true };
  }
  if (canvas) {
    options.recordCanvas = true;
    options.canvas = canvas;
    options.dataURLOptions = { quality: canvas.quality, type: canvas.type };
  }
  return options;
};
