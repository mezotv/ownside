/**
 * Rybbit scores how much a browser looks automated and sends the score with every
 * event. Each signal has a bit in the mask and a weight in the score.
 */
const signals = {
  automationApi: { bit: 1, weight: 3 },
  defaultViewport1024x768: { bit: 64, weight: 3 },
  defaultViewport1280x1200: { bit: 1024, weight: 3 },
  defaultViewport800x600: { bit: 32, weight: 3 },
  emptyPlugins: { bit: 16, weight: 1 },
  impossibleDimensions: { bit: 128, weight: 3 },
  missingChrome: { bit: 4, weight: 1 },
  outerDimensionsWeird: { bit: 256, weight: 2 },
  pluginApiAbsence: { bit: 512, weight: 0 },
  squareScreen: { bit: 2048, weight: 3 },
  swiftShader: { bit: 8, weight: 1 },
  zeroOuterDimensions: { bit: 2, weight: 2 },
} as const;
type Signal = keyof typeof signals;

interface Host extends Window {
  chrome?: object;
}
interface Page extends Document {
  prerendering?: boolean;
}

const highestScore = 10;
const smallestScreen = 200;
const largestScreen = 8192;
/** Browsers can report an outer size slightly below the inner one. */
const frameTolerance = 8;
const markers = [
  "__driver_evaluate",
  "__driver_unwrapped",
  "__fxdriver_evaluate",
  "__fxdriver_unwrapped",
  "__nightmare",
  "__selenium_evaluate",
  "__selenium_unwrapped",
  "__webdriver_evaluate",
  "__webdriver_script_fn",
  "__webdriver_script_func",
  "__webdriver_script_function",
  "__webdriver_unwrapped",
  "_phantom",
  "callPhantom",
  "domAutomation",
  "domAutomationController",
];
const defaultScreens = new Map<string, Signal>([
  ["800x600", "defaultViewport800x600"],
  ["1024x768", "defaultViewport1024x768"],
  ["1280x1200", "defaultViewport1280x1200"],
]);

const isDesktop = (agent: string) =>
  /Windows NT|Macintosh|X11|Linux x86_64/u.test(agent) &&
  !/Mobile|Android|iPhone|iPad/u.test(agent);
const isChromium = (agent: string) =>
  agent.includes("Chrome/") && !/\bwv\b/u.test(agent);

export const screenSignals = (
  width: number,
  height: number,
  agent: string
): Signal[] => {
  const plausible = [width, height].every(
    (size) => size >= smallestScreen && size <= largestScreen
  );
  if (!plausible) {
    return ["impossibleDimensions"];
  }
  const found: Signal[] = width === height ? ["squareScreen"] : [];
  const preset = defaultScreens.get(`${width}x${height}`);
  if (preset && isDesktop(agent)) {
    found.push(preset);
  }
  return found;
};

const rendererName = () => {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl");
  if (!context) {
    return "";
  }
  try {
    const names = [String(context.getParameter(context.RENDERER))];
    const details = context.getExtension("WEBGL_debug_renderer_info");
    if (details) {
      names.push(String(context.getParameter(details.UNMASKED_RENDERER_WEBGL)));
    }
    return names.join(" ").toLowerCase();
  } finally {
    // Browsers limit the number of live contexts on a page.
    context.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
  }
};
const usesSoftwareRenderer = () => {
  try {
    return rendererName().includes("swiftshader");
  } catch {
    return false;
  }
};

const collectSignals = () => {
  const host: Host = window;
  const page: Page = document;
  const { plugins, userAgent, webdriver } = navigator;
  const { innerHeight, innerWidth, outerHeight, outerWidth, screen } = host;
  const found = new Set(screenSignals(screen.width, screen.height, userAgent));
  if (webdriver || markers.some((name) => name in host || name in page)) {
    found.add("automationApi");
  }
  if (!page.prerendering && (outerHeight === 0 || outerWidth === 0)) {
    found.add("zeroOuterDimensions");
  }
  if (
    Math.min(innerHeight, innerWidth, outerHeight, outerWidth) > 0 &&
    (outerWidth + frameTolerance < innerWidth ||
      outerHeight + frameTolerance < innerHeight)
  ) {
    found.add("outerDimensionsWeird");
  }
  if (isChromium(userAgent)) {
    if (!host.chrome) {
      found.add("missingChrome").add("pluginApiAbsence");
    }
    if (!plugins?.length) {
      found.add("emptyPlugins").add("pluginApiAbsence");
    }
  }
  if (usesSoftwareRenderer()) {
    found.add("swiftShader");
  }
  return found;
};

const inspect = () => {
  let mask = 0;
  let score = 0;
  for (const name of collectSignals()) {
    mask += signals[name].bit;
    score += signals[name].weight;
  }
  return { mask, score: Math.min(score, highestScore) };
};

/** Inspect the browser once. A prerendered page has no window yet, so ask again later. */
export const automationProbe = () => {
  let known: ReturnType<typeof inspect> | undefined;
  return () => {
    const page: Page = document;
    if (page.prerendering) {
      return inspect();
    }
    known ??= inspect();
    return known;
  };
};
