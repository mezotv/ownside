import type { Context } from "./context.js";
import { cookieHash, randomInteger } from "./encoding.js";
import type { Query } from "./encoding.js";
import { pageKey } from "./page-key.js";
import { googleDomain } from "./regions.js";

const frameVersion = "6cg0";
let pageNumber = "";
/** One random value per page, which a server container uses to join requests. */
const pageRandom = () => {
  pageNumber ||= `${randomInteger()}.${Math.floor(Date.now() / 1000)}`;
  return pageNumber;
};

const sharesLabels = (left: string, right: string, count: number) => {
  const [own, other] = [left.split("."), right.split(".")];
  return (
    own.length >= count &&
    other.length >= count &&
    own.slice(-count).join(".") === other.slice(-count).join(".")
  );
};

/** How the host of the container relates to the host of the page. */
export const relationOf = (container: string, page: string) => {
  if (container === page) {
    return "1";
  }
  if (container.endsWith(`.${page}`)) {
    return "2";
  }
  if (page.endsWith(`.${container}`)) {
    return "3";
  }
  if (sharesLabels(container, page, 3)) {
    return "6";
  }
  return sharesLabels(container, page, 2) ? "5" : "4";
};

const hostOf = (url: string) =>
  new URL(url, location.href).hostname.replace(/^www\./u, "").toLowerCase();

export interface ServerSettings {
  /** The tag itself measured the event. */
  automatic: boolean;
  /** The hit follows a consent update. */
  granted: boolean;
  matches: boolean;
  redacts: boolean;
  region?: string | undefined;
  restricted?: boolean | undefined;
  signals: boolean;
  url: string;
}

const flag = (value: boolean) => (value ? "1" : undefined);

/** Extra fields that a server container needs to serve advertising products. */
export const serverFields = (
  { consent, environment, place, privacy }: Context,
  settings: ServerSettings
): Query => {
  const { automatic, restricted } = settings;
  const strings = Object.fromEntries(
    Object.entries(privacy.fields()).map(([name, value]) => [
      `sst.${name}`,
      value,
    ])
  );
  return {
    ...strings,
    "gap.sstd": relationOf(
      hostOf(settings.url),
      location.hostname.replace(/^www\./u, "")
    ),
    "sst.adr": flag(consent.active && settings.redacts),
    "sst.em_event": flag(automatic),
    "sst.etld": googleDomain(place.country),
    "sst.gch": "1",
    "sst.gcsub": settings.region,
    "sst.gcut": settings.granted ? "3" : undefined,
    "sst.lpc": `${cookieHash(pageKey())}`,
    "sst.navt": environment.navigation,
    "sst.ngs": flag(!settings.signals),
    "sst.rdp": restricted === undefined ? undefined : `${restricted ? 1 : 0}`,
    "sst.rnd": consent.active ? pageRandom() : undefined,
    "sst.sp": flag(automatic),
    "sst.sw_exp": flag(consent.allowed("analytics_storage")),
    "sst.syn": flag(settings.granted),
    "sst.tft": `${environment.startedAt}`,
    "sst.ude": settings.matches ? "1" : "0",
    ur: place.region ?? place.country,
  };
};

/** The page that the original opens to prepare its service worker. */
export const serverFrame = (url: string) => {
  const query = new URLSearchParams({ "1p": "1", origin: location.origin });
  return `${url.replace(/\/$/u, "")}/_/service_worker/${frameVersion}/sw_iframe.html?${query}`;
};
