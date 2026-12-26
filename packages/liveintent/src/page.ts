import { liveConnectError, asError } from "./failures.js";

const attempt = <Result>(read: () => Result) => {
  try {
    return read();
  } catch {
    // A window on another origin does not reveal its address.
  }
};

/** Find the address of the outermost page that this frame can identify. */
const topAddress = () => {
  const { ancestorOrigins } = window.location;
  const chain: Window[] = [window];
  let current: Window = window;
  while (current !== window.top && chain.length < 50) {
    current = current.parent;
    chain.push(current);
  }
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const found =
      attempt(() => chain[index]?.location.href) ||
      attempt(() => chain[index - 1]?.document.referrer) ||
      (index > 0 && ancestorOrigins?.[index - 1]);
    if (found) {
      return found;
    }
  }
};

export interface PageDetails {
  canonical: string | undefined;
  referrer: string | undefined;
  url: URL | undefined;
}
export const pageDetails = (): PageDetails => {
  const address = topAddress();
  return {
    canonical:
      document.querySelector("link[rel='canonical']")?.getAttribute("href") ??
      undefined,
    referrer: attempt(() => window.top?.document.referrer),
    url: address ? new URL(address) : undefined,
  };
};

/** Accounts write their patterns without Unicode mode, which rejects some of them. */
export const accountPattern = (source: string, flags = "") =>
  new RegExp(source, flags);

export interface UrlSettings {
  mode?: "full" | "no_path" | undefined;
  queryParametersFilter?: string | undefined;
}
export interface CollectedUrl {
  blocked: string[];
  pathRemoved: boolean;
  url: URL | undefined;
}
/** Apply the account's rules for what a reported address may contain. */
export const collectedUrl = (
  source: URL | undefined,
  { mode, queryParametersFilter: filter }: UrlSettings,
  failed: (error: Error) => void
): CollectedUrl => {
  if (!source) {
    return { blocked: [], pathRemoved: false, url: undefined };
  }
  const url = new URL(source);
  const pathRemoved = mode === "no_path" && url.pathname !== "/";
  if (pathRemoved) {
    url.pathname = "";
  }
  const blocked = new Set<string>();
  if (filter) {
    try {
      const pattern = accountPattern(filter);
      for (const name of url.searchParams.keys()) {
        if (pattern.test(name)) {
          blocked.add(name);
        }
      }
    } catch (error) {
      failed(
        liveConnectError(
          "FailedToStripQueryParameterError",
          "Failed to strip query parameters",
          asError(error instanceof Error ? error : String(error))
        )
      );
    }
    for (const name of blocked) {
      url.searchParams.delete(name);
    }
  }
  return { blocked: [...blocked], pathRemoved, url };
};
