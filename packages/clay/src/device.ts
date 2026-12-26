import { sha256 } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";

const attempt = <Result, Fallback>(read: () => Result, fallback: Fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

interface DeviceNavigator extends Navigator {
  deviceMemory?: number;
}
const hardware = (): Fields => {
  const device: DeviceNavigator = navigator;
  return {
    deviceMemory: device.deviceMemory ?? null,
    hardwareConcurrency: device.hardwareConcurrency ?? null,
    maxTouchPoints: device.maxTouchPoints ?? 0,
    platform: device.platform || null,
  };
};

const storageWorks = (
  area: "localStorage" | "sessionStorage",
  name: string
) => {
  const key = `${name}${Math.random()}`;
  const works = writeStorage(area, key, "1") && readStorage(area, key) === "1";
  writeStorage(area, key, null);
  return works;
};
const features = (): Fields => ({
  colorDepth: screen.colorDepth ?? null,
  cookiesEnabled: navigator.cookieEnabled ?? null,
  indexedDBSupport: attempt(() => Boolean(window.indexedDB), false),
  localStorageSupport: storageWorks("localStorage", "__ls_test__"),
  sessionStorageSupport: storageWorks("sessionStorage", "__ss_test__"),
});

const display = (): Fields => ({
  devicePixelRatio: window.devicePixelRatio ?? null,
  screenResolution: { height: screen.height, width: screen.width },
  timezoneOffset: new Date().getTimezoneOffset(),
});

const drawing = async () => {
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 60;
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.fillStyle = "#f0f";
  context.fillRect(0, 0, 240, 60);
  context.textBaseline = "alphabetic";
  context.fillStyle = "#0f0";
  context.font = "16px 'Arial'";
  context.fillText("Cañvas FP 😎 12345", 2, 20);
  context.strokeStyle = "#00f";
  context.lineWidth = 1.5;
  context.strokeRect(10, 10, 100, 30);
  context.globalCompositeOperation = "multiply";
  context.fillStyle = "#ff0";
  context.beginPath();
  context.arc(120, 30, 20, 0, 2 * Math.PI);
  context.fill();
  return await sha256(canvas.toDataURL());
};

const graphics = (): Value => {
  const context = document.createElement("canvas").getContext("webgl");
  if (!context) {
    return null;
  }
  const names = context.getExtension("WEBGL_debug_renderer_info");
  const read = (kind: number): string => context.getParameter(kind) || "";
  return {
    renderer: read(names?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER),
    vendor: read(names?.UNMASKED_VENDOR_WEBGL ?? context.VENDOR),
  };
};

const candidates = [
  "Arial",
  "Verdana",
  "Times New Roman",
  "Courier New",
  "Trebuchet MS",
  "Georgia",
  "Helvetica",
  "Tahoma",
  "Palatino",
  "Garamond",
  "Bookman",
  "Candara",
  "Calisto MT",
  "Segoe UI",
  "San Francisco",
  "SF Pro Text",
  "Roboto",
  "Noto Sans",
  "Ubuntu",
  "Cantarell",
];
/** A font is present if text set in it differs in size from every generic family. */
const fonts = () => {
  const sample = document.createElement("span");
  sample.textContent = "mmmmmmmmmmlliWWWWWw12345";
  Object.assign(sample.style, {
    fontSize: "72px",
    left: "-9999px",
    position: "absolute",
  });
  document.body.append(sample);
  const measure = (family: string) => {
    sample.style.fontFamily = family;
    return `${sample.offsetWidth}x${sample.offsetHeight}`;
  };
  const generic = ["monospace", "sans-serif", "serif"].map((family) => ({
    family,
    size: measure(family),
  }));
  const found = candidates.filter((font) =>
    generic.some(({ family, size }) => measure(`'${font}',${family}`) !== size)
  );
  sample.remove();
  return found;
};

const sound = async () => {
  const context = new OfflineAudioContext(1, 44_100, 44_100);
  const tone = context.createOscillator();
  tone.type = "triangle";
  tone.frequency.value = 1000;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -20;
  compressor.knee.value = 15;
  compressor.ratio.value = 12;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;
  tone.connect(compressor);
  compressor.connect(context.destination);
  tone.start(0);
  const rendered = await context.startRendering();
  const samples = rendered.getChannelData(0);
  const step = Math.floor(samples.length / 500);
  let text = "";
  for (
    let index = 0;
    index < samples.length && text.length < 20_000;
    index += step
  ) {
    text += `${Math.round((samples[index] ?? 0) * 1_000_000)},`;
  }
  return await sha256(text);
};

const orNull = async <Result>(read: () => Promise<Result>) => {
  try {
    return await read();
  } catch {
    return null;
  }
};
const rendering = async (): Promise<Fields> => {
  const [canvasHash, audioHash] = await Promise.all([
    orNull(drawing),
    orNull(sound),
  ]);
  return {
    audioHash,
    canvasHash,
    fontsDetected: attempt(fonts, null),
    webglRenderer: attempt(graphics, null),
  };
};

const blocksAds = () => {
  const bait = document.createElement("div");
  bait.className = "adsbox ad-banner ad-unit advertisement";
  Object.assign(bait.style, {
    height: "10px",
    left: "-9999px",
    position: "absolute",
    width: "10px",
  });
  document.body.append(bait);
  const isHidden =
    getComputedStyle(bait).display === "none" ||
    bait.offsetParent === null ||
    bait.clientHeight === 0;
  bait.remove();
  return isHidden;
};
const mediaDevices = async () => {
  const counts: Fields = {};
  const devices = await navigator.mediaDevices.enumerateDevices();
  for (const { kind } of devices) {
    counts[kind] = Number(counts[kind] ?? 0) + 1;
  }
  return counts;
};
const has = (text: string, words: string[]) =>
  words.some((word) => text.includes(word));
/** Whether the platform and the user agent name different systems. */
const platformsDiffer = () => {
  const agent = navigator.userAgent.toLowerCase();
  const platform = navigator.platform.toLowerCase();
  return (
    (platform.includes("win") && !agent.includes("win")) ||
    (has(platform, ["mac", "iphone", "ipad"]) &&
      !has(agent, ["mac", "os x", "iphone", "ipad"])) ||
    (platform.includes("linux") && !agent.includes("linux"))
  );
};
const browser = async (): Promise<Fields> => ({
  adblockDetected: attempt(blocksAds, null),
  doNotTrack: navigator.doNotTrack || "unspecified",
  hasLiedFlags: {
    ua_platform_mismatch: platformsDiffer(),
    webdriver: navigator.webdriver,
  },
  language: navigator.language || null,
  mediaDevicesSummary: await orNull(mediaDevices),
  plugins: Array.from(
    navigator.plugins,
    ({ description, filename, name }): Fields => ({
      description,
      filename,
      name,
    })
  ),
  userAgent: navigator.userAgent || null,
});

/** The readings behind each digest, and the longest time to wait for an idle moment. */
export const readings = {
  de: { read: display, within: 1500 },
  ped: { read: browser, within: 2000 },
  rs: { read: rendering, within: 3000 },
  sg: { read: features, within: 1000 },
  sh: { read: hardware, within: 500 },
};
