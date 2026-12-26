import { readCookie } from "@ownside/core/cookies";

const crawler =
  /bot\b|bot[/;_-]|crawl|spider|slurp|headless|lighthouse|prerender|phantomjs|facebookexternalhit|mediapartners|pingdom|gtmetrix|ptst\/|validator|curl|wget|python|axios|httpclient|java\/|preview|feedfetcher|scraper/iu;

/** Whether the visitor opted out with Klaviyo's cookie, or is a crawler. */
export const isExcluded = () =>
  crawler.test(navigator.userAgent) || readCookie("__kla_off") === "true";
