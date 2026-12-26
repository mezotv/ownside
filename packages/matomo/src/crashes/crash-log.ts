import { md5Hex } from "@ownside/core/digests";

import type { Tracker } from "../tracker.js";
import { readParameter } from "../url.js";
import { placeOf } from "./stack.js";

export interface Crash {
  message: string;
  resource_uri: string | undefined;
  stack: string | null | undefined;
}
interface Prepared {
  request: string;
  tracker: Tracker;
}

const longest = 255;

/** The digest under which Matomo stores crashes that an account ignores. */
const digestOf = (request: string) => {
  const message = readParameter(request, "cra")
    .replaceAll(/\s+/gu, " ")
    .toLowerCase()
    .trim()
    .slice(0, longest);
  const uri = placeOf(readParameter(request, "cra_st"))?.uri ?? "";
  const source = uri.slice(0, longest).replace(/^[a-z\d]+:\/\//iu, "");
  return md5Hex(`${message}.${source}`);
};

/** Send prepared crashes, except those that the account ignores. */
export class CrashLog {
  #ignored: Record<string, readonly string[]> = {};
  #held: Prepared[] = [];
  #isDrawn = false;
  /** Keep crashes and send only one of them, for sites with many errors. */
  keepsOne = false;
  /** This visitor is part of the sample that reports a kept crash. */
  isSampled = true;

  ignore(digests: Record<string, readonly string[]>) {
    this.#ignored = digests;
  }

  send(prepared: Prepared, isDrawn = false) {
    const { request, tracker } = prepared;
    const ignored = this.#ignored[tracker.getSiteId()] ?? [];
    if (ignored.length > 0 && ignored.includes(digestOf(request))) {
      return;
    }
    if (this.keepsOne && !isDrawn) {
      this.#held.push(prepared);
      return;
    }
    tracker.queueRequest(request, true);
    if (tracker.CrashAnalytics) {
      tracker.CrashAnalytics.requests += 1;
    }
  }

  /** Send one of the kept crashes, once for each page. */
  draw() {
    const chosen = this.#held[Math.floor(Math.random() * this.#held.length)];
    if (chosen && this.isSampled && !this.#isDrawn) {
      this.#isDrawn = true;
      this.send(chosen, true);
    }
  }
}
