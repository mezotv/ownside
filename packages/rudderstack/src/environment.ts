import { later } from "@ownside/core/client";

import { readScreen, readTimezone, readUserAgent } from "./page.js";
import { version } from "./settings.js";
import type { Fields, Value } from "./values.js";

interface HintNavigator extends Navigator {
  userAgentData?: Fields & {
    getHighEntropyValues: (names: string[]) => Promise<Fields>;
    toJSON: () => Fields;
  };
}
interface SnippetPage extends Window {
  RudderSnippetVersion?: string;
  rudderAnalyticsBuildType?: string;
}
const hintNames = [
  "architecture",
  "bitness",
  "brands",
  "mobile",
  "model",
  "platform",
  "platformVersion",
  "uaFullVersion",
  "fullVersionList",
  "wow64",
];
const name = "RudderLabs JavaScript SDK";

/** Details about the browser and the page for the context of every event. */
export const watchEnvironment = (hintLevel: Value, signal: AbortSignal) => {
  const page: SnippetPage = window;
  const { userAgentData }: HintNavigator = navigator;
  let hints: Fields | undefined;
  let screen = readScreen();
  const { language } = navigator;
  const timezone = readTimezone();
  const userAgent = readUserAgent();
  const { RudderSnippetVersion, rudderAnalyticsBuildType } = page;

  if (hintLevel === "default") {
    hints = userAgentData?.toJSON();
  } else if (hintLevel === "full" && userAgentData) {
    const read = async () => {
      try {
        hints = await userAgentData.getHighEntropyValues(hintNames);
      } catch {
        // The browser can deny the detailed hints.
      }
    };
    read();
  }

  let cancel: (() => void) | undefined;
  window.addEventListener(
    "resize",
    () => {
      cancel?.();
      cancel = later(signal, 250, () => {
        screen = readScreen();
      });
    },
    { signal }
  );

  return (): Fields => ({
    app: {
      installType: "cdn",
      name,
      namespace: "com.rudderlabs.javascript",
      version,
    },
    library: {
      name,
      snippetVersion: RudderSnippetVersion,
      variant: rudderAnalyticsBuildType,
      version,
    },
    locale: language,
    os: { name: "", version: "" },
    screen,
    timezone,
    "ua-ch": hints,
    userAgent,
  });
};
export type Environment = ReturnType<typeof watchEnvironment>;
