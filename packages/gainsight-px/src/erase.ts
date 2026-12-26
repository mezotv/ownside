import { cookieEntries, writeCookie } from "@ownside/core/cookies";

import { isInFrame } from "./frame-messages.js";
import type { PxConfig } from "./settings.js";
import { Settings } from "./settings.js";
import { recordingCookie } from "./visitor.js";

const prefixes = ["apt.", "apt_dch_", "px.guide.", "px.kc."];
const others = new Set([
  "aptCurrentGuideUrl",
  "aptGuideSelectedLanguage",
  "aptMapperDockingPosition",
  "px.badge",
  recordingCookie,
]);
const isOurs = (name: string) =>
  others.has(name) || prefixes.some((prefix) => name.startsWith(prefix));

const eraseCookies = () => {
  const { hostname, protocol } = window.location;
  const labels = hostname.split(".");
  // The settings that chose the domain may be unknown, so every one is cleared.
  const places = [
    "",
    ...labels.map((_, index) => `; domain=${labels.slice(index).join(".")}`),
  ];
  const isFramed = window.self !== window.top;
  const suffix =
    isFramed && protocol === "https:" ? "; SameSite=None; Secure" : "";
  const names = new Set(cookieEntries().map(([name]) => name));
  for (const name of [...names].filter((item) => isOurs(item))) {
    for (const place of places) {
      writeCookie(name, "", `max-age=0; path=/${place}${suffix}`);
    }
  }
};
const eraseStorage = (open: () => Storage) => {
  try {
    const storage = open();
    const names = Array.from({ length: storage.length }, (_, index) =>
      storage.key(index)
    );
    for (const name of names) {
      if (name !== null && isOurs(name)) {
        storage.removeItem(name);
      }
    }
  } catch {
    // Storage is switched off, so it holds nothing.
  }
};

/** Delete all that PX keeps in this browser. It works without a running copy. */
export const eraseVisitor = (config: PxConfig) => {
  const settings = new Settings();
  settings.applyPage(config);
  if (isInFrame(settings)) {
    // The visitor belongs to the page around this frame.
    return;
  }
  eraseCookies();
  eraseStorage(() => window.localStorage);
  eraseStorage(() => window.sessionStorage);
};
