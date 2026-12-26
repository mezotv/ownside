interface BrowserHints {
  architecture?: string;
  bitness?: string;
  brands?: { brand: string; version: string }[];
  mobile?: boolean;
  model?: string;
  platform?: string;
  platformVersion?: string;
  uaFullVersion?: string;
  fullVersionList?: { brand: string; version: string }[];
  formFactors?: string[];
  wow64?: boolean;
}
interface ClientNavigator extends Navigator {
  userAgentData?: {
    getHighEntropyValues: (keys: string[]) => Promise<BrowserHints>;
  };
}

export const readHints = async (
  keys: (keyof BrowserHints)[],
  nav: ClientNavigator = navigator
) => {
  try {
    return await nav.userAgentData?.getHighEntropyValues(keys);
  } catch {
    // A permissions policy can deny access to client hints.
  }
};
