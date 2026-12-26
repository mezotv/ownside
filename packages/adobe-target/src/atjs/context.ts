import type { Fields } from "@ownside/core/values";

import type { Config } from "./settings.js";

interface Brand {
  brand: string;
  version: string;
}
interface UserAgentData {
  brands?: Brand[];
  getHighEntropyValues: (names: string[]) => Promise<{
    architecture?: string;
    bitness?: string;
    fullVersionList?: Brand[];
    model?: string;
    platformVersion?: string;
  }>;
  mobile?: boolean;
  platform?: string;
}
interface HintedNavigator extends Navigator {
  userAgentData?: UserAgentData;
}

const listed = (brands: Brand[] = []) =>
  brands.map(({ brand, version }) => `"${brand}";v="${version}"`).join(", ");
const readHints = async (detailed: boolean): Promise<Fields> => {
  // SAFETY: The added member is optional, because only some browsers have it.
  const { userAgentData } = navigator as HintedNavigator;
  if (!userAgentData) {
    return {};
  }
  const { brands, mobile, platform } = userAgentData;
  const basic = {
    browserUAWithMajorVersion: listed(brands),
    mobile,
    platform,
  };
  if (!detailed) {
    return basic;
  }
  const { architecture, bitness, fullVersionList, model, platformVersion } =
    await userAgentData.getHighEntropyValues([
      "architecture",
      "bitness",
      "model",
      "platformVersion",
      "fullVersionList",
    ]);
  return {
    ...basic,
    architecture,
    bitness,
    browserUAWithFullVersion: listed(fullVersionList),
    model,
    platformVersion,
  };
};

const graphicsCard = () => {
  try {
    const canvas = document.createElement("canvas").getContext("webgl");
    const details = canvas?.getExtension("WEBGL_debug_renderer_info");
    const name: string | null | undefined =
      details && canvas?.getParameter(details.UNMASKED_RENDERER_WEBGL);
    return name ?? null;
  } catch {
    return null;
  }
};
const orientation = () => {
  const { height, orientation: current, width } = screen;
  if (!current) {
    return width > height ? "landscape" : "portrait";
  }
  return current.type?.split("-")[0] ?? null;
};

/** Describe the browser, the screen and the page for the audiences of a request. */
export const createContext = () => {
  const webGLRenderer = graphicsCard();
  let hints: Fields | undefined;
  return {
    describe(given: Fields | undefined, { crossDomain }: Config): Fields {
      if (given?.["channel"] === "web") {
        return given;
      }
      const { colorDepth, height, width } = screen;
      const { clientHeight, clientWidth } = document.documentElement;
      return {
        address: { referringUrl: document.referrer, url: location.href },
        beacon: given?.["beacon"],
        browser: { host: location.hostname, webGLRenderer },
        channel: "web",
        clientHints: hints ?? {},
        crossDomain,
        geo: given?.["geo"],
        screen: {
          colorDepth,
          height,
          orientation: orientation(),
          pixelRatio: devicePixelRatio,
          width,
        },
        timeOffsetInMinutes: -new Date().getTimezoneOffset(),
        userAgent: navigator.userAgent,
        window: { height: clientHeight, width: clientWidth },
      };
    },
    async prepare({ allowHighEntropyClientHints = false }: Config) {
      hints ??= await readHints(allowHighEntropyClientHints);
    },
  };
};
export type PageContext = ReturnType<typeof createContext>;
