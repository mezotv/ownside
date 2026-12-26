import type { Fields } from "@ownside/core/values";

import { mergeInto } from "./data.js";
import type { Extension } from "./extension.js";
import type { Runtime } from "./runtime.js";

export const libraryVersion = "2.30.0";

interface HintedNavigator extends Navigator {
  userAgentData?: {
    getHighEntropyValues: (names: string[]) => Promise<Fields>;
  };
}

const twoDigits = (value: number) => String(value).padStart(2, "0");
/** An ISO date that keeps the visitor's own time and offset. */
export const localTime = (date: Date) => {
  const offset = date.getTimezoneOffset();
  const minutes = Math.abs(offset);
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()];
  const milliseconds = String(date.getMilliseconds()).padStart(3, "0");
  const zone = `${offset > 0 ? "-" : "+"}${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;
  return `${day.map(twoDigits).join("-")}T${time.map(twoDigits).join(":")}.${milliseconds}${zone}`;
};

const orientation = () => {
  const [named] = screen.orientation?.type?.split("-") ?? [];
  if (named === "portrait" || named === "landscape") {
    return named;
  }
  return ["portrait", "landscape"].find(
    (name) => window.matchMedia?.(`(orientation: ${name})`).matches
  );
};

const web = (): Fields => ({
  web: {
    webPageDetails: { URL: location.href },
    webReferrer: { URL: document.referrer },
  },
});
const device = (): Fields => {
  const screenOrientation = orientation();
  return {
    device: {
      screenHeight: Math.round(screen.height),
      screenWidth: Math.round(screen.width),
      ...(screenOrientation && { screenOrientation }),
    },
  };
};
const environment = (): Fields => {
  const { clientHeight, clientWidth } = document.documentElement;
  return {
    environment: {
      browserDetails: {
        viewportHeight: Math.round(clientHeight),
        viewportWidth: Math.round(clientWidth),
      },
      type: "browser",
    },
  };
};
const place = (): Fields => {
  const now = new Date();
  return {
    placeContext: {
      localTime: localTime(now),
      localTimezoneOffset: now.getTimezoneOffset(),
    },
  };
};
const hintNames = [
  "architecture",
  "bitness",
  "model",
  "platformVersion",
  "wow64",
];
const clientHints = async (runtime: Runtime): Promise<Fields> => {
  const { userAgentData }: HintedNavigator = navigator;
  if (!userAgentData) {
    return {};
  }
  try {
    const hints = await userAgentData.getHighEntropyValues(hintNames);
    const userAgentClientHints = Object.fromEntries(
      hintNames
        .filter((name) => hints[name] !== undefined)
        .map((name) => [name, hints[name]])
    );
    return { environment: { browserDetails: { userAgentClientHints } } };
  } catch (error) {
    runtime.logger.warn(
      `Unable to collect user-agent client hints. ${String(error)}`
    );
    return {};
  }
};
const sources = new Map<string, (runtime: Runtime) => Fields | Promise<Fields>>(
  [
    ["web", web],
    ["device", device],
    ["environment", environment],
    ["placeContext", place],
    ["highEntropyUserAgentHints", clientHints],
  ]
);

/** Describe the page and browser in every event. */
export const contextExtension = (runtime: Runtime): Extension => {
  const { config, logger } = runtime;
  const selected = config.context.flatMap((name, index) => {
    const source = sources.get(name);
    if (!source) {
      logger.warn(`Invalid context[${index}]: '${name}' is not available.`);
      return [];
    }
    return [source];
  });
  return {
    hooks: {
      async event({ event }) {
        const parts = await Promise.all(
          selected.map(async (source) => await source(runtime))
        );
        const collected: Fields = {
          implementationDetails: {
            environment: "browser",
            name: "https://ns.adobe.com/experience/alloy",
            version: libraryVersion,
          },
          timestamp: new Date().toISOString(),
        };
        for (const part of parts) {
          mergeInto(collected, part);
        }
        event.mergeXdm(collected);
      },
    },
    name: "Context",
  };
};
