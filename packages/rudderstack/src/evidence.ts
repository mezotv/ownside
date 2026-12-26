import type { Fields } from "./values.js";

const software =
  /SwiftShader|llvmpipe|softpipe|Software Rasterizer|Microsoft Basic Render|Mesa OffScreen/iu;
const hidden = /^(?:WebKit WebGL|Mozilla)$/iu;
const vendors: [string, RegExp][] = [
  ["apple", /Apple/iu],
  ["nvidia", /NVIDIA|GeForce|Quadro/iu],
  ["amd", /\bAMD\b|Radeon|\bATI\b/iu],
  ["intel", /Intel/iu],
  ["qualcomm", /Adreno|Qualcomm/iu],
  ["arm", /Mali|\bARM\b/iu],
  ["google", /Google|SwiftShader/iu],
  ["mesa", /Mesa|llvmpipe/iu],
];

const readRenderer = () => {
  const context = document.createElement("canvas").getContext("webgl");
  try {
    const names = [
      context?.RENDERER,
      context?.getExtension("WEBGL_debug_renderer_info")
        ?.UNMASKED_RENDERER_WEBGL,
    ];
    return names
      .map((name) =>
        name === undefined ? "" : String(context?.getParameter(name) ?? "")
      )
      .find((name) => name && !hidden.test(name));
  } catch {
    // Some browsers refuse to name the graphics processor.
  } finally {
    context?.getExtension("WEBGL_lose_context")?.loseContext();
  }
};
const describeRenderer = () => {
  const renderer = readRenderer();
  return renderer
    ? {
        class: software.test(renderer) ? "software" : "hardware",
        vendorFamily:
          vendors.find(([, pattern]) => pattern.test(renderer))?.[0] ?? "other",
      }
    : { class: "unavailable", vendorFamily: "unknown" };
};

interface DeviceNavigator extends Navigator {
  connection?: { rtt?: number };
  deviceMemory?: number;
}
const roundTo = (value: number, step: number) =>
  Math.round(value * step) / step;

const watchBrowser = (signal: AbortSignal) => {
  const gpu = describeRenderer();
  const focusAtLoad = document.hasFocus();
  let trusted = 0;
  let unfocused = 0;
  const count = (event: Event) => {
    if (event.isTrusted) {
      trusted += 1;
      unfocused += document.hasFocus() ? 0 : 1;
    }
  };
  for (const name of ["pointerdown", "keydown"]) {
    window.addEventListener(name, count, {
      capture: true,
      passive: true,
      signal,
    });
  }
  return () => {
    const device: DeviceNavigator = navigator;
    const rtt = device.connection?.rtt;
    return {
      automation: { webdriver: navigator.webdriver },
      collectorVersion: "hosted-env-1",
      deviceMemory: device.deviceMemory ?? null,
      dpr: roundTo(window.devicePixelRatio, 100),
      focusAtLoad,
      frame: [
        screen.width,
        screen.height,
        screen.availWidth,
        screen.availHeight,
        window.outerWidth,
        window.outerHeight,
        window.innerWidth,
        window.innerHeight,
        window.screenX,
        window.screenY,
      ].map((value) => Math.round(value)),
      gpu,
      hardwareConcurrency: navigator.hardwareConcurrency,
      inputs: { trusted, unfocused },
      rttBucket:
        rtt === undefined ? null : Math.min(1000, 50 * Math.round(rtt / 50)),
      schemaVersion: 1,
    };
  };
};

const emptyCounts = () => ({
  burstKeyGaps: 0,
  clickHoldMsSum: 0,
  clicks: 0,
  clicksNoMove: 0,
  excludedKeys: 0,
  keyGapMsSum: 0,
  keyGaps: 0,
  keyHoldMsSum: 0,
  keys: 0,
  mouseMoves: 0,
  pastes: 0,
  shortClicks: 0,
  shortKeys: 0,
  touchEvents: 0,
});
type Counts = ReturnType<typeof emptyCounts>;
const secretFields =
  /(?:^|\s)(?:cc-|one-time-code|current-password|new-password)/iu;
const longest = 2000;

const isField = (target: EventTarget | undefined) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLElement && target.isContentEditable);
const isSecret = (target: EventTarget | undefined) =>
  target instanceof HTMLElement &&
  ((target instanceof HTMLInputElement && target.type === "password") ||
    secretFields.test(target.getAttribute("autocomplete") ?? ""));
/** Only text fields count. Secrets and marked parts of the page do not. */
const isExcluded = (event: Event) => {
  const path = event.composedPath();
  return (
    !isField(path[0]) ||
    isSecret(path[0]) ||
    path.some(
      (item) =>
        (item instanceof HTMLElement || item instanceof SVGElement) &&
        item.dataset.rudderEvidence === "exclude"
    )
  );
};

/** Count input and how long it takes. The keys themselves are never kept. */
const watchInput = (signal: AbortSignal) => {
  const counts = emptyCounts();
  let reported = emptyCounts();
  let shortestHold: number | null = null;
  const started = performance.now();
  const elapsed = () => performance.now() - started;
  const buttons = new Map<number, { isStill: boolean; time: number }>();
  const keys = new Map<string, number>();
  let lastKey: number | undefined;
  let lastMove = -Infinity;
  const on = <Name extends keyof WindowEventMap>(
    name: Name,
    listener: (event: WindowEventMap[Name]) => void
  ) =>
    window.addEventListener(name, listener, {
      capture: true,
      passive: true,
      signal,
    });

  on("mousemove", () => {
    counts.mouseMoves += 1;
    lastMove = elapsed();
  });
  on("mousedown", ({ button }) => {
    const time = elapsed();
    buttons.set(button, { isStill: time - lastMove > 500, time });
  });
  on("mouseup", ({ button }) => {
    const press = buttons.get(button);
    buttons.delete(button);
    const hold = press ? elapsed() - press.time : Infinity;
    if (press && hold <= longest) {
      counts.clicks += 1;
      counts.clickHoldMsSum += hold;
      counts.shortClicks += hold < 15 ? 1 : 0;
      counts.clicksNoMove += press.isStill ? 1 : 0;
      shortestHold = Math.min(shortestHold ?? hold, hold);
    }
  });
  on("keydown", (event) => {
    if (event.repeat) {
      return;
    }
    if (isExcluded(event)) {
      counts.excludedKeys += 1;
      return;
    }
    const time = elapsed();
    const gap = lastKey === undefined ? Infinity : time - lastKey;
    if (gap <= longest) {
      counts.keyGaps += 1;
      counts.keyGapMsSum += gap;
      counts.burstKeyGaps += gap < 5 ? 1 : 0;
    }
    lastKey = time;
    if (event.code) {
      keys.set(event.code, time);
    }
  });
  on("keyup", (event) => {
    const pressed = keys.get(event.code);
    keys.delete(event.code);
    const hold = pressed === undefined ? Infinity : elapsed() - pressed;
    if (hold <= longest && !isExcluded(event)) {
      counts.keys += 1;
      counts.keyHoldMsSum += hold;
      counts.shortKeys += hold < 10 ? 1 : 0;
    }
  });
  on("paste", () => {
    counts.pastes += 1;
  });
  on("touchstart", () => {
    counts.touchEvents += 1;
  });

  const since = (name: keyof Counts) =>
    roundTo(counts[name] - reported[name], 10);
  return {
    elapsed: () => roundTo(elapsed(), 10),
    /** What happened since the previous event. */
    take() {
      const summary = {
        burstKeyGaps: since("burstKeyGaps"),
        clickHoldMsMin:
          shortestHold === null ? null : roundTo(shortestHold, 10),
        clickHoldMsSum: since("clickHoldMsSum"),
        clicks: since("clicks"),
        clicksNoMove: since("clicksNoMove"),
        excludedKeys: since("excludedKeys"),
        keyGapMsSum: since("keyGapMsSum"),
        keyGaps: since("keyGaps"),
        keyHoldMsSum: since("keyHoldMsSum"),
        keys: since("keys"),
        mouseMoves: since("mouseMoves"),
        pastes: since("pastes"),
        shortClicks: since("shortClicks"),
        shortKeys: since("shortKeys"),
        touchEvents: since("touchEvents"),
      };
      reported = { ...counts };
      shortestHold = null;
      return summary;
    },
  };
};

/** Signs of automated visits: how input arrives and what the browser runs on. */
export const collectEvidence = (signal: AbortSignal) => {
  const input = watchInput(signal);
  const browser = watchBrowser(signal);
  const windowId = crypto.randomUUID();
  let sequence = 0;
  return (): Fields => {
    sequence += 1;
    return {
      collectorVersion: "agent-evidence-summary-1",
      elapsedMs: input.elapsed(),
      hostedEnv: browser(),
      profile: "summary",
      schemaVersion: 2,
      sequence: sequence - 1,
      summary: input.take(),
      windowId,
    };
  };
};
