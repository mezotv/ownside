import type { Config } from "./options.js";
import { parseUrl } from "./urls.js";

export type Target = "api" | "assets" | "flags" | "ui";
type Region = "custom" | "eu" | "us";

const shared = "i.posthog.com";
const withoutSlash = (host: string) => host.trim().replace(/\/$/u, "");
const ingestion = ["/s/", "/e/", "/i/", "/api/conversations/v1/widget/"];

const regionOf = (host: string): Region => {
  const found =
    /https:\/\/(?<region>app|us|eu)(?:-assets)?(?:\.i)?\.posthog\.com/iu.exec(
      host
    )?.groups?.region;
  if (!found) {
    return "custom";
  }
  return found.toLowerCase() === "eu" ? "eu" : "us";
};
const address = (url: string) => {
  const parsed = parseUrl(url);
  return parsed && parsed.origin + parsed.pathname;
};

/** Choose the PostHog host for a path. Custom hosts serve every kind of request. */
export class Router {
  readonly #config: () => Config;
  /** Rewritten capture addresses, so that replay can leave out its own requests. */
  readonly #rewritten = new Set<string>();
  constructor(config: () => Config) {
    this.#config = config;
  }
  get apiHost() {
    const host = withoutSlash(this.#config().api_host);
    return host === "https://app.posthog.com"
      ? "https://us.i.posthog.com"
      : host;
  }
  get uiHost() {
    const { ui_host: configured } = this.#config();
    const host = configured
      ? withoutSlash(configured)
      : this.apiHost.replace(`.${shared}`, ".posthog.com");
    return host === "https://app.posthog.com" ? "https://us.posthog.com" : host;
  }
  get region() {
    return regionOf(this.apiHost);
  }

  #base(target: Target, path: string) {
    const { asset_host: assets, flags_api_host: flags } = this.#config();
    if (target === "flags") {
      return flags ? withoutSlash(flags) : this.apiHost;
    }
    if (target === "assets" && assets?.trim() && path.startsWith("/static/")) {
      return withoutSlash(assets);
    }
    const { region } = this;
    if (region === "custom") {
      return this.apiHost;
    }
    return target === "assets"
      ? `https://${region}-assets.${shared}`
      : `https://${region}.${shared}`;
  }

  url(target: Target, path = "") {
    const suffix = path && !path.startsWith("/") ? `/${path}` : path;
    if (target === "ui") {
      return this.uiHost + suffix;
    }
    const url = this.#base(target, suffix) + suffix;
    const { rewriteRequestPath: rewrite } = this.#config();
    if (!rewrite) {
      return url;
    }
    const result = String(rewrite(new URL(url, document.baseURI)));
    const known = address(result);
    if (
      known &&
      target === "api" &&
      ingestion.some((prefix) => suffix.startsWith(prefix))
    ) {
      this.#rewritten.add(known);
    }
    return result;
  }
  isIngestion(url: string) {
    const known = address(url);
    return known !== undefined && this.#rewritten.has(known);
  }
}
