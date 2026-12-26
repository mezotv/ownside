import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import type { Addresses, PageAddress } from "./addresses.js";
import { addressOf } from "./addresses.js";
import { Batches } from "./batches.js";
import type { PullContext } from "./engagement-pull.js";
import { EngagementPull } from "./engagement-pull.js";
import { fullStoryFacts } from "./full-story.js";
import type { Hub } from "./hub.js";
import type { Run } from "./run.js";
import type { PageFacts, Settings } from "./settings.js";
import { decoded, queryOf } from "./text.js";
import type { Transport } from "./transport.js";
import { withCacheKey } from "./transport.js";
import type { Visitor } from "./visitor.js";

export interface PxTrackedEvent {
  /** Facts for this event only, next to the global context. */
  context?: Fields | undefined;
  /** Whether the frame of the event wants to send events together. */
  isBatched?: boolean | undefined;
  /** The ID of the frame that the event comes from. */
  frame?: string | undefined;
  /** Properties that copies in frames have read for this event. */
  fromFrames?: Fields | undefined;
  /** The name of a custom event. */
  name?: string | undefined;
  onAnswer?: ((answer: Fields) => void) | undefined;
  /** Replaces the address of a page view. */
  page?: PageFacts | undefined;
  properties?: Fields | undefined;
  target?: Element | undefined;
  type: string;
}
export interface TrackerContext {
  addresses: Addresses;
  globalContext: () => Fields;
  hub: Hub;
  isShowing: () => boolean;
  knowledgeCenter: () => string | undefined;
  onAnswer: PullContext["onAnswer"];
  /** Properties that the account reads from the page for an event. */
  pageProperties: (event: PxTrackedEvent, page: PageAddress) => Fields;
  run: Run;
  settings: Settings;
  signal: AbortSignal;
  transport: Transport;
  visitor: Visitor;
}
const closing = new Set([
  "engagementCompletedClosed",
  "engagementDroppedClosed",
]);
const longestAddress = 2083;
/** How long other events wait for the answer to an identify. */
const identifyLimit = 1000;

const bodyOf = (event: PxTrackedEvent, context: Fields): Fields => {
  const { properties } = event;
  let body: Fields = { ...properties };
  if (event.type === "feature" && !properties?.fmf) {
    const match = Object.fromEntries([
      ["id", properties?.id],
      ["femr", true],
    ]);
    body = { fmf: [match] };
  } else if (event.type === "custom") {
    body = { epr: properties ?? {} };
  }
  const facts = { ...event.context, ...context };
  return Object.keys(facts).length > 0 ? { ...body, gco: facts } : body;
};
const pageOf = ({ page, type }: PxTrackedEvent) => {
  const current = addressOf(window.location);
  if (type !== "pageview" || !page) {
    return current;
  }
  const given = page.url ? addressOf(page.url) : current;
  return page.path ? { ...given, path: page.path } : given;
};

/** Sends events in order and holds them back while PX identifies the user. */
export class Tracker {
  readonly batches: Batches;
  readonly pull: EngagementPull;
  readonly #context: TrackerContext;
  #isReady = false;
  #isHolding = false;
  #queue: PxTrackedEvent[] = [];
  #cancelHold: (() => void) | undefined;
  constructor(context: TrackerContext) {
    const { settings, signal, transport, visitor } = context;
    this.#context = context;
    this.pull = new EngagementPull({
      ...context,
      isIdentifying: () => this.#isHolding,
    });
    this.batches = new Batches(settings, transport, signal, () =>
      this.pull.start(visitor.sessionId)
    );
  }
  get isIdentifying() {
    return this.#isHolding;
  }
  /** Send an event, or keep it until PX is ready for it. */
  track(event: PxTrackedEvent) {
    if (!this.#context.settings.is("enableTag")) {
      return;
    }
    if (this.#isReady && !this.#isHolding) {
      this.send(event);
    } else {
      this.#queue.push(event);
    }
  }
  release() {
    this.#isReady = true;
    this.#isHolding = false;
    if (!this.#context.settings.is("enableTag")) {
      return;
    }
    for (let next = this.#queue.shift(); next; next = this.#queue.shift()) {
      this.send(next);
      if (next.type === "identify") {
        this.hold();
        return;
      }
    }
  }
  /** Drop every event that waits, because the visitor refused. */
  forget() {
    this.#cancelHold?.();
    this.#isHolding = false;
    this.#queue = [];
    this.batches.forget();
  }
  pause() {
    this.#isReady = false;
  }
  hold() {
    this.#cancelHold?.();
    this.#isHolding = true;
    this.#cancelHold = later(this.#context.signal, identifyLimit, () =>
      this.release()
    );
  }
  endHold() {
    this.#cancelHold?.();
    this.release();
  }
  /** Whether the settings, the page and consent still allow an event. */
  #isReported(type: string) {
    const { addresses, settings, signal, visitor } = this.#context;
    return (
      !signal.aborted &&
      settings.is("enableTag") &&
      !visitor.isDesktop &&
      (type === "identify" || !addresses.isExcluded())
    );
  }
  /** Send an event now. `isFresh` first renews the visitor and the session. */
  send(event: PxTrackedEvent, isFresh = event.type !== "sessionInitialized") {
    const { addresses, globalContext, hub, settings, visitor } = this.#context;
    const { isBatched, name, onAnswer, page, type } = event;
    const { signal: run } = this.#context.run;
    if (!this.#isReported(type)) {
      return;
    }
    if (isFresh) {
      visitor.ensure();
    }
    const facts = type === "pageview" ? page : undefined;
    const shown = addresses.mask(pageOf(event), {
      referrer: facts?.referrer ?? document.referrer,
      title: facts?.title ?? document.title,
    });
    const properties = bodyOf(event, globalContext());
    const found = this.#context.pageProperties(event, shown);
    if (run.aborted) {
      // The page refused while it masked the address.
      return;
    }
    if (Object.keys(found).length > 0) {
      properties.tpj = found;
    }
    const { clientHeight, clientWidth } = document.documentElement;
    const payload: Fields = Object.fromEntries([
      ...Object.entries(visitor.facts),
      ["et", type],
      ["rf", shown.referrer],
      ["sc", shown.scheme],
      ["ho", shown.host],
      ["pa", decoded(shown.path)],
      ["q", decoded(shown.query)],
      ["ha", decoded(shown.hash)],
      ["sch", window.innerHeight || clientHeight],
      ["scw", window.innerWidth || clientWidth],
      ["pt", shown.title],
      ...(name ? [["cet", name]] : []),
      ...Object.entries(fullStoryFacts(settings)),
      ["ep", JSON.stringify(properties)],
      ...(closing.has(type) ? [["ei", properties.engagementId]] : []),
    ]);
    const isCounted = type !== "sessionInitialized";
    if (isCounted) {
      this.pull.noteEvent();
    }
    this.#deliver(withCacheKey(payload), { isBatched, onAnswer, properties });
    if (isCounted && !this.batches.accepts(type, isBatched)) {
      this.pull.start(visitor.sessionId);
    }
    hub.emit(type);
  }
  #deliver(
    payload: Fields,
    { isBatched, onAnswer, properties = {} }: Partial<PxTrackedEvent>
  ) {
    const { settings, transport } = this.#context;
    const { ep: _text, ...rest } = payload;
    if (this.batches.accepts(String(payload.et), isBatched)) {
      this.batches.add({ onAnswer, payload, properties });
      return;
    }
    if (settings.is("usePOST")) {
      transport.send(
        `${settings.api}/v2/command`,
        {
          body:
            Object.keys(properties).length > 0
              ? { ...rest, ep: properties }
              : rest,
          parameters: { et: payload.et, p: payload.p },
        },
        onAnswer
      );
      return;
    }
    const isCritical = payload.et === "identify";
    const address = `${settings.api}/v1/command`;
    if (`${address}?${queryOf(payload)}`.length <= longestAddress) {
      transport.send(address, { isCritical, parameters: payload }, onAnswer);
      return;
    }
    transport.send(
      address,
      { body: properties, isCritical, parameters: rest },
      onAnswer
    );
  }
}
