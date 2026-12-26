import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { Addresses } from "./addresses.js";
import { addressOf } from "./addresses.js";
import { fullStoryFacts } from "./full-story.js";
import type { Hub } from "./hub.js";
import type { Settings } from "./settings.js";
import { decoded } from "./text.js";
import type { Transport } from "./transport.js";
import { withCacheKey } from "./transport.js";
import type { Visitor } from "./visitor.js";

export interface PullContext {
  addresses: Addresses;
  hub: Hub;
  settings: Settings;
  signal: AbortSignal;
  transport: Transport;
  visitor: Visitor;
  /** The context that the page has set. */
  globalContext: () => Fields;
  isIdentifying: () => boolean;
  /** Whether an engagement is on the page. No other is fetched meanwhile. */
  isShowing: () => boolean;
  /** The knowledge center of the last answer. */
  knowledgeCenter: () => string | undefined;
  /** Show what the answer contains. Returns whether that includes an engagement. */
  onAnswer: (answer: Fields, session: Value) => boolean;
}

/** Asks PX for engagements, badges and the knowledge center after events. */
export class EngagementPull {
  readonly #context: PullContext;
  #isRunning = false;
  #isDone = false;
  #session: Value;
  #lastPull = 0;
  #isRestarting = false;
  #lastEvent = 0;
  #pausedLimit: number | undefined;
  constructor(context: PullContext) {
    this.#context = context;
  }
  noteEvent() {
    this.#lastEvent = Date.now();
  }
  start(session?: Value) {
    const { hub, isShowing, settings } = this.#context;
    if (!settings.is("enableTag") || isShowing()) {
      return;
    }
    const isElsewhere =
      settings.is("crossProductEngagement") &&
      window.sessionStorage.getItem("apt.localCache") !== null;
    if (this.#isRunning || isElsewhere) {
      if (session && this.#session !== session && !this.#isRestarting) {
        // PX adds one listener however many events wait.
        this.#isRestarting = true;
        hub.once("ENGAGEMENT_FETCH", () => {
          this.#isRestarting = false;
          this.start();
        });
      }
      return;
    }
    this.#isRunning = true;
    this.#session = session ?? this.#session;
    this.#isDone = false;
    this.#step(1, session);
  }
  #step(count: number, session: Value) {
    const { hub, isIdentifying, settings, signal } = this.#context;
    if (!settings.is("enableTag")) {
      this.#isRunning = false;
      return;
    }
    if (this.#isDone) {
      return;
    }
    if (count > settings.number("maxEngagementCalls")) {
      this.#isRunning = false;
      this.#session = undefined;
      hub.emit("ENGAGEMENT_FETCH");
      return;
    }
    const delay = settings.number("engagementCallDelay");
    const now = Date.now();
    const isEarly = Math.max(this.#lastEvent, this.#lastPull) + delay > now;
    if (isEarly || isIdentifying()) {
      // Before the first pull, PX looks again after a whole delay.
      const wait = this.#lastPull === 0 ? delay : this.#lastPull + delay - now;
      later(signal, Math.max(wait, 10), () => this.#step(count, session));
      return;
    }
    this.fetch(session ? { s: session } : {});
    this.#lastPull = now;
    this.#step(count + 1, session);
  }
  /** Ask at once. The masked address of the page goes along, and `extra` facts. */
  fetch(extra: Fields = {}) {
    const { addresses, globalContext, knowledgeCenter, settings, transport } =
      this.#context;
    const { onAnswer, visitor } = this.#context;
    if (!settings.is("enableTag") || addresses.isExcluded()) {
      return;
    }
    const facts: Fields = {
      ...visitor.facts,
      ...extra,
      ...fullStoryFacts(settings),
    };
    visitor.ensure();
    const page = addresses.mask(addressOf(window.location));
    const path = decoded(page.path);
    const query = decoded(page.query);
    const hash = decoded(page.hash);
    const center = knowledgeCenter();
    const parameters = withCacheKey({
      ...facts,
      ...Object.fromEntries([
        ["sc", page.scheme],
        ["ho", page.host],
        ["pa", path],
        ["q", query],
        ["ha", hash],
        ["u", page.host + path + query + hash],
        ["gcx", JSON.stringify(globalContext())],
        ...(center ? [["kcid", center]] : []),
      ]),
    });
    transport.send(`${settings.api}/v2/inapp`, { parameters }, (answer) => {
      if (onAnswer(answer, facts.s)) {
        this.#isDone = true;
        this.#isRunning = false;
      }
    });
  }
  /** Stop or resume engagements, as `enableEngagements` asks. */
  enable(isEnabled: Value) {
    const { settings } = this.#context;
    if (isEnabled === true) {
      if (this.#pausedLimit !== undefined) {
        settings.force("maxEngagementCalls", this.#pausedLimit);
        this.#pausedLimit = undefined;
        this.start();
      }
      return true;
    }
    if (isEnabled !== false) {
      return false;
    }
    this.#pausedLimit ??= settings.number("maxEngagementCalls");
    settings.force("maxEngagementCalls", 0);
    return true;
  }
}
