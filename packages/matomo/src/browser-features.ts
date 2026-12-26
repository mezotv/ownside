import { sha1Hex } from "@ownside/core/digests";
import { readHints } from "@ownside/core/hints";

const formats = [
  ["pdf", "application/pdf"],
  ["qt", "video/quicktime"],
  ["realp", "audio/x-pn-realaudio-plugin"],
  ["wma", "application/x-mplayer2"],
  ["fla", "application/x-shockwave-flash"],
  ["java", "application/x-java-vm"],
  ["ag", "application/x-silverlight"],
] as const;

interface HintedNavigator extends Navigator {
  userAgentData?: {
    brands?: { brand: string; version: string }[];
    getHighEntropyValues?: object;
    platform?: string;
  };
}
type Hints = Awaited<ReturnType<typeof readHints>>;
const hinted = (): HintedNavigator => navigator;

/** Screen, plug-in and client hint details that Matomo adds to every request. */
export class BrowserFeatures {
  #features = new Map<string, string>();
  #hints: Hints = {};
  #state: "idle" | "pending" | "ready" = "idle";
  readonly #changed: () => void;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  /** The browser has client hints that have not arrived yet. */
  get waiting() {
    return (
      this.#state !== "ready" &&
      hinted().userAgentData?.getHighEntropyValues !== undefined
    );
  }

  stopWaiting() {
    this.#state = "ready";
  }

  async #readHints() {
    this.#state = "pending";
    const { brands, platform } = hinted().userAgentData ?? {};
    this.#hints = {
      ...(brands && { brands }),
      ...(platform !== undefined && { platform }),
    };
    const found = await readHints([
      "brands",
      "model",
      "platform",
      "platformVersion",
      "uaFullVersion",
      "fullVersionList",
      "formFactors",
    ]);
    if (found) {
      const { brands: _short, uaFullVersion: _version, ...rest } = found;
      this.#hints = rest.fullVersionList ? rest : found;
    }
    this.#state = "ready";
    this.#changed();
  }

  detect() {
    if (this.waiting && this.#state === "idle") {
      void this.#readHints();
    }
    if (this.#features.has("res")) {
      return;
    }
    const { cookieEnabled, mimeTypes } = navigator;
    if (mimeTypes.length > 0) {
      for (const [name, format] of formats) {
        this.#features.set(
          name,
          mimeTypes.namedItem(format)?.enabledPlugin ? "1" : "0"
        );
      }
    }
    this.#features.set("cookie", cookieEnabled ? "1" : "0");
    this.#features.set("res", `${screen.width}x${screen.height}`);
  }

  clear() {
    this.#features = new Map();
  }

  /** Parameters for a request. */
  suffix() {
    const features = Array.from(
      this.#features,
      ([name, value]) => `&${name}=${value}`
    ).join("");
    return `&uadata=${encodeURIComponent(JSON.stringify(this.#hints))}${features}`;
  }

  /** A short digest that pages of one browser share across domains. */
  deviceId() {
    const { platform, userAgent } = navigator;
    const features = JSON.stringify(Object.fromEntries(this.#features));
    return sha1Hex(`${userAgent}${platform}${features}`).slice(0, 6);
  }
}
