import {
  browserName,
  browserVersion,
  deviceName,
  eventProperties,
  isCrawler,
} from "./environment.js";

/** The parts of `mixpanel._` that pages and browser extensions read. */
export const helpers = {
  info: {
    browser: browserName,
    browserVersion,
    device: deviceName,
    properties: eventProperties,
  },
  isBlockedUA: isCrawler,
};
