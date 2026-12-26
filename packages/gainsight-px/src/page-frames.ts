import type { Fields } from "@ownside/core/values";
import { fieldsOf, isFlag, isText, listOf, textOf } from "@ownside/core/values";

import type { FeatureRules } from "./feature-rules.js";
import { FrameElements } from "./frame-elements.js";
import type { FrameContext, ReceivedMessage } from "./frame-messages.js";
import { names } from "./frame-messages.js";
import type { Frame } from "./frame-registry.js";
import { FrameRegistry } from "./frame-registry.js";
import type { Hub } from "./hub.js";
import type { PageProperties } from "./page-properties.js";
import type { Run } from "./run.js";
import type { PxTrackedEvent } from "./tracker.js";

export interface PageFramesContext extends FrameContext {
  features: FeatureRules;
  hub: Hub;
  onIdentify: (properties: Fields) => void;
  onLead: (email: string, values: Fields) => void;
  /** Runs when a form in a frame names a lead. */
  onLeadForm: (email: string, values: Fields) => void;
  onTrack: (event: PxTrackedEvent) => void;
  properties: PageProperties;
  run: Run;
}
/** Frames cannot send these. */
const refused = new Set(["engagementPull", "pageView", "sessionInitialized"]);

/** Events with properties that PX reads from elements. */
const readable = new Set(["click", "feature", "linkClick"]);

/** Works with the copies of PX inside of the frames of the page. */
export class PageFrames {
  readonly #context: PageFramesContext;
  readonly #elements: FrameElements;
  readonly #registry: FrameRegistry;
  constructor(context: PageFramesContext) {
    this.#context = context;
    this.#registry = new FrameRegistry(context);
    this.#elements = new FrameElements(
      this.#registry,
      context.hub,
      context.signal
    );
  }
  start() {
    const { features, hub, settings } = this.#context;
    const registry = this.#registry;
    settings.findInFrames = (rule) => this.#elements.find(rule);
    registry.on(names.track, (message) => this.#track(message));
    registry.on(names.lead, ({ content }) => this.#lead(content));
    registry.on(names.features, ({ content }) =>
      features.accept(listOf(content.featureMatchData))
    );
    registry.start((frame) => {
      this.#tellSettings(true, frame);
      this.#tellRules(frame);
      this.#tellProperties(frame);
      // What already waits for an element may find it in this frame.
      hub.emit("frameElement");
    });
    hub.on("configured", () => {
      this.#tellSettings(false);
      this.#tellProperties();
    });
    hub.on("featureRules", () => this.#tellRules());
    hub.on("pageview", () => this.#tellProperties());
    hub.on("reset", () => this.#elements.clear());
  }
  #tellSettings(isInitializeCallForIframe: boolean, frame?: Frame) {
    const { settings } = this.#context;
    if (settings.server && settings.is("useTopWindowConfig")) {
      this.#registry.tell(
        names.settings,
        { isInitializeCallForIframe, sdkConfiguration: settings.server },
        frame
      );
    }
  }
  #tellRules(frame?: Frame) {
    const { raw } = this.#context.features;
    if (raw.length > 0) {
      this.#registry.tell(names.rules, { rules: raw }, frame);
    }
  }
  #tellProperties(frame?: Frame) {
    if (!this.#registry.isEmpty) {
      const { forFrames } = this.#context.properties;
      this.#registry.tell(names.properties, forFrames, frame);
    }
  }
  /** Send what a frame has seen, as an event of this page. */
  #track({ content, frame }: ReceivedMessage) {
    const { onIdentify, onTrack, settings } = this.#context;
    const type = textOf(content.aptrinsicEventType);
    const {
      iframeId: _frame,
      resolvedTrackingProperties: resolved,
      ...properties
    } = fieldsOf(content.properties);
    const { useTrackEventBatching: isBatched } = fieldsOf(
      content.batchingConfig
    );
    if (!type || refused.has(type) || !settings.is("enableTag")) {
      return;
    }
    if (type === "identify") {
      if (settings.is("enableIdentifyFromIFrame")) {
        onIdentify(properties);
      }
      return;
    }
    const event: PxTrackedEvent = {
      context: fieldsOf(content.passedGlobalContext),
      isBatched: isFlag(isBatched) ? isBatched : undefined,
      name: textOf(content.customEventName),
      type,
    };
    if (type === "pageview") {
      event.page = {
        path: textOf(properties.path),
        referrer: textOf(properties.referrer),
        title: textOf(properties.title),
        url: textOf(properties.url),
      };
    } else {
      event.properties = properties;
    }
    if (resolved) {
      event.frame = frame;
      event.fromFrames = fieldsOf(resolved);
    }
    onTrack(event);
  }
  #lead({ email, formFields, source, userData }: Fields) {
    const { onLead, onLeadForm, settings } = this.#context;
    if (!isText(email) || !settings.is("enableTag")) {
      return;
    }
    if (source === "FORM") {
      onLeadForm(email, fieldsOf(formFields));
    } else if (source === "API") {
      onLead(email, fieldsOf(userData));
    }
  }
  /** The first text that a selector finds in a frame. */
  async textOf(cssSelector: string) {
    const answers = await this.#registry.ask(names.text, { cssSelector });
    return answers.map(({ content }) => textOf(content.text)).find(Boolean);
  }
  /** Ask the frames for properties of a click that this page cannot read. */
  complete(event: PxTrackedEvent, onDone: (event: PxTrackedEvent) => void) {
    const missing =
      readable.has(event.type) && !this.#registry.isEmpty
        ? this.#context.properties.missing(event)
        : [];
    if (missing.length === 0) {
      onDone(event);
      return;
    }
    const { signal: run } = this.#context.run;
    const work = async () => {
      const answers = await this.#registry.ask(
        names.resolve,
        { clickPropertyIds: missing },
        { without: event.frame }
      );
      if (run.aborted) {
        return;
      }
      const found = missing.map((id) => [
        id,
        answers
          .map(({ content }) => fieldsOf(content.resolvedProperties)[id])
          .find(Boolean) ?? "",
      ]);
      onDone({
        ...event,
        fromFrames: { ...event.fromFrames, ...Object.fromEntries(found) },
      });
    };
    void work();
  }
}
