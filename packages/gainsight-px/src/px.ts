import { every, later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf } from "@ownside/core/values";

import { addressOf, Addresses } from "./addresses.js";
import type { PxArgument } from "./arguments.js";
import { dataOf, isRecord, recordOf } from "./arguments.js";
import { AttributeCipher } from "./attribute-cipher.js";
import { Badges } from "./badges.js";
import type { AutocaptureScope } from "./collectors.js";
import { observeInteractions, observePages } from "./collectors.js";
import { Cookies } from "./cookies.js";
import { DefaultFont } from "./default-font.js";
import { Elements } from "./elements.js";
import { Engagements } from "./engagements.js";
import { eraseVisitor } from "./erase.js";
import { FeatureRules, forgetTexts } from "./feature-rules.js";
import { accountOf, shortened, userOf } from "./fields.js";
import { FrameLink } from "./frame-link.js";
import { isInFrame, names } from "./frame-messages.js";
import { GlobalContext } from "./global-context.js";
import { movableKeys } from "./guide-memory.js";
import { GuideStore } from "./guide-store.js";
import { Hub } from "./hub.js";
import { KnowledgeCenter } from "./knowledge-center.js";
import { MemberLogin } from "./member-login.js";
import { PageFrames } from "./page-frames.js";
import { PageProperties } from "./page-properties.js";
import { Run } from "./run.js";
import { removeStyles } from "./scoped-css.js";
import { segmentIdentity } from "./segment.js";
import { SessionRecording } from "./session-recording.js";
import type { SessionRecorder } from "./session-recording.js";
import type { PxConfig } from "./settings.js";
import { Settings } from "./settings.js";
import { decoded, isBlank, queryOf } from "./text.js";
import { Tracker } from "./tracker.js";
import type { PxTrackedEvent } from "./tracker.js";
import { Transport, withCacheKey } from "./transport.js";
import { sessionCookie, Visitor, visitorType } from "./visitor.js";

const refresh = 600_000;
const sessionGrace = 20;
/** Pick up a guide that led to this page from another one. */
const restoreGuide = () => {
  for (const key of movableKeys) {
    const value = window.localStorage.getItem(key);
    if (value !== null) {
      window.sessionStorage.setItem(key, value);
      window.localStorage.removeItem(key);
    }
  }
};

export type PxState = "loading" | "off" | "on";
export interface PxContext {
  autocapture: AutocaptureScope;
  config: PxConfig;
  /** Runs when the settings of the account are known, before PX begins. */
  onConfigured: () => void;
  /** Tells the installer to change what the page sees. */
  onState: (state: PxState, px: Px) => void;
  product: string;
  recorder?: SessionRecorder | undefined;
  signal: AbortSignal;
}

/** One running copy of PX. */
export class Px {
  readonly addresses: Addresses;
  readonly badges: Badges;
  readonly cipher: AttributeCipher;
  readonly cookies: Cookies;
  readonly engagements: Engagements;
  readonly features: FeatureRules;
  readonly font: DefaultFont;
  readonly frames: PageFrames;
  readonly globalContext: GlobalContext;
  readonly hub: Hub;
  readonly properties: PageProperties;
  readonly recording: SessionRecording;
  /** Ends with a refusal, by consent or by `enableTag`. */
  readonly run: Run;
  readonly settings = new Settings();
  readonly signal: AbortSignal;
  readonly tracker: Tracker;
  readonly transport: Transport;
  readonly visitor: Visitor;
  readonly knowledgeCenter: KnowledgeCenter;
  readonly login: MemberLogin;
  /** Whether PX runs in a frame, for the copy in the page around it. */
  readonly isFramed: boolean;
  readonly #context: PxContext;
  #config: PxConfig;
  /** Leads to the copy of PX in the page around this frame. */
  #link: FrameLink | undefined;
  /** What a refusal has held up. The next grant goes on with it. */
  #pending: (() => void) | undefined;
  #stopWatch: (() => void) | undefined;
  readonly #store: GuideStore;
  constructor(context: PxContext) {
    const { config, product, signal } = context;
    const { settings } = this;
    this.#context = context;
    this.#config = config;
    // The parts below already look at the settings of the page.
    settings.applyPage(config);
    this.isFramed = isInFrame(settings);
    this.signal = signal;
    this.run = new Run(signal);
    this.hub = new Hub(signal);
    signal.addEventListener("abort", () => removeStyles(settings), {
      once: true,
    });
    this.addresses = new Addresses(settings);
    this.cipher = new AttributeCipher(settings);
    this.cookies = new Cookies(settings, signal);
    this.transport = new Transport(product, settings, this.run);
    this.globalContext = new GlobalContext(() =>
      this.hub.emit("globalContextChanged", this.globalContext.value)
    );
    this.#store = new GuideStore(settings, this.cookies, signal);
    this.visitor = new Visitor(product, settings, this.cookies, this.#store, {
      onSaved: () => this.#watchSession(),
      onStarted: () => this.tracker.track({ type: "sessionInitialized" }),
    });
    this.properties = new PageProperties(settings, () =>
      this.addresses.current()
    );
    this.tracker = new Tracker({
      ...this.#parts(),
      addresses: this.addresses,
      globalContext: () => this.globalContext.value,
      isShowing: () => this.engagements.isShowing,
      knowledgeCenter: () => this.knowledgeCenter.id,
      onAnswer: (answer, session) => {
        const isShown = this.show(answer, session);
        this.hub.emit("inapp", answer);
        return isShown;
      },
      pageProperties: (event, page) => this.properties.resolve(event, page),
    });
    this.recording = new SessionRecording({
      ...this.#parts(),
      cookies: this.cookies,
      recorder: context.recorder,
    });
    this.engagements = new Engagements(this, this.#store);
    this.badges = new Badges(this, this.engagements.openBadge);
    this.login = new MemberLogin(this, () => this.knowledgeCenter.currentId);
    this.knowledgeCenter = new KnowledgeCenter({
      engagements: this.engagements,
      host: this,
      login: this.login,
      sendFeedback: (details) => this.feedback(details),
      store: this.#store,
    });
    this.font = new DefaultFont(settings, signal);
    this.features = new FeatureRules({
      ...this.#parts(),
      cipher: this.cipher,
      onLoaded: () => this.hub.emit("featureRules"),
      report: (matches) =>
        this.track({ properties: { fmf: matches }, type: "feature" }),
      textInFrames: (selector) => this.frames.textOf(selector),
    });
    this.frames = new PageFrames({
      ...this.#parts(),
      cookies: this.cookies,
      features: this.features,
      onIdentify: (properties) => {
        this.hub.emit("identifying");
        this.#identifyWith(properties);
      },
      onLead: (email, values) => this.#leadWith(email, values),
      onLeadForm: this.leadForm,
      onTrack: (event) => this.track(event),
      properties: this.properties,
    });
  }
  /** Take down what belongs to a session once its cookie has ended. */
  #watchSession() {
    const life = this.settings.number("sessionCookieTTL") + sessionGrace;
    this.#stopWatch?.();
    this.#stopWatch = later(this.signal, life, () => {
      if (!this.cookies.get(sessionCookie)) {
        this.engagements.clear();
        this.hub.emit("sessionExpired");
      }
    });
  }
  #parts() {
    const { hub, run, settings, signal, transport, visitor } = this;
    return { hub, run, settings, signal, transport, visitor };
  }
  track(event: PxTrackedEvent) {
    if (this.#link) {
      this.#trackInPage(this.#link, event);
      return;
    }
    if (event.type === "click" || event.type === "linkClick") {
      this.features.lookForTexts();
    }
    this.frames.complete(event, (item) => this.tracker.track(item));
  }
  /** Leave an event to the page around this frame. */
  #trackInPage(link: FrameLink, event: PxTrackedEvent) {
    const { name, page, properties, target, type } = event;
    if (!this.isOn || this.addresses.isExcluded()) {
      return;
    }
    const isClick = type === "click" || type === "linkClick";
    const resolved =
      isClick && target ? this.properties.resolveInFrame(target) : undefined;
    const context = this.globalContext.value;
    link.send(names.track, {
      aptrinsicEventType: type,
      batchingConfig: {
        useTrackEventBatching: this.settings.is("useTrackEventBatching"),
      },
      customEventName: name,
      passedGlobalContext:
        Object.keys(context).length > 0 ? context : undefined,
      properties:
        type === "pageview"
          ? { ...page }
          : {
              ...properties,
              ...(resolved && {
                iframeId: link.id,
                resolvedTrackingProperties: resolved,
              }),
            },
    });
  }
  /** Hand an answer to the parts that show something on the page. */
  show(answer: Fields, session?: Value, origin?: Fields) {
    const { engagement } = answer;
    const hasEngagement = Array.isArray(engagement)
      ? engagement.length > 0
      : Boolean(engagement);
    this.hub.emit("answer", answer, session);
    if (hasEngagement) {
      if (isPresent(session)) {
        this.#store.set("apt.engagementSessionId", String(session));
      }
      this.engagements.show(engagement, origin);
    }
    return hasEngagement;
  }
  get isOn() {
    return this.settings.is("enableTag");
  }
  /** Whether the visitor refused with `enableTag`. */
  get isRefused() {
    return this.settings.isRefused;
  }
  start() {
    if (this.isFramed) {
      this.#join();
      return;
    }
    if (!this.isRefused) {
      restoreGuide();
    }
    this.frames.start();
    this.#prepare(() => this.#begin());
    every(this.signal, refresh, () => this.#refresh());
  }
  /** Work for the page around this frame, without a visitor of its own. */
  #join() {
    const { cookies, features, properties, settings, signal } = this;
    this.visitor.standBack();
    let isWaiting = settings.is("useTopWindowConfig");
    const link = new FrameLink({
      cookies,
      onProperties: ({ clickTrackingFeatures, trackingPropertiesMetaData }) =>
        properties.load({
          clientSideFeatureMatchMetadata: clickTrackingFeatures,
          trackingPropertiesMetadata: trackingPropertiesMetaData,
        }),
      onRules: (rules) => {
        void features.use(listOf(rules));
      },
      onSettings: (content) => {
        this.#apply(content);
        if (isWaiting && this.isOn) {
          isWaiting = false;
          this.#beginInFrame(link);
        }
      },
      resolve: (ids) => properties.readElements(ids.map(String)),
      settings,
      signal,
    });
    this.#link = link;
    if (isWaiting) {
      link.start();
      return;
    }
    this.#prepare(() => {
      link.start();
      this.#beginInFrame(link);
    });
  }
  #beginInFrame(link: FrameLink) {
    this.#loadStyles();
    this.#context.onState("on", this);
    observeInteractions({
      ...this.#observed(),
      features: {
        click: (element) => {
          const featureMatchData = this.features.matching(element);
          if (featureMatchData.length > 0) {
            link.send(names.features, { featureMatchData });
          }
        },
      },
    });
  }
  #configuration(isKnown = this.visitor.type !== "0") {
    const { api } = this.settings;
    const { id } = this.visitor;
    return this.transport.read(`${api}/v3/configuration`, {
      isCritical: true,
      parameters: {
        p: this.visitor.product,
        ...(isKnown && id ? { ai: id } : undefined),
      },
    });
  }
  /** After an identify, only the settings themselves are read again. */
  #apply(answer: Value, isRefetch = false) {
    const fields = fieldsOf(answer);
    this.settings.applyServer(fields.sdkConfiguration);
    this.settings.applyPage(this.#config);
    if (this.#link) {
      this.font.load(fields);
      return;
    }
    if (!isRefetch) {
      this.properties.load(fields);
      this.font.load(fields);
    }
    this.hub.emit("configured", fields, isRefetch);
  }
  #configure(onRead: () => void) {
    const { signal: run } = this.run;
    const work = async () => {
      const answer = await this.#configuration();
      if (run.aborted) {
        return;
      }
      if (answer) {
        this.#apply(answer.value);
      }
      onRead();
    };
    void work();
  }
  /** Read the settings and begin. After a refusal, this waits for a grant. */
  #prepare(onReady: () => void) {
    this.#pending = () => this.#prepare(onReady);
    if (this.isRefused) {
      return;
    }
    this.#configure(() => {
      this.#pending = undefined;
      this.#context.onConfigured();
      this.#proceed(onReady);
    });
  }
  #proceed(onReady: () => void) {
    if (this.isRefused) {
      this.#pending = () => this.#proceed(onReady);
    } else if (this.isOn) {
      onReady();
    } else {
      this.#context.onState("off", this);
    }
  }
  #refresh() {
    if (this.isRefused) {
      return;
    }
    const wasOn = this.isOn;
    this.#configure(() =>
      this.#proceed(() => {
        if (wasOn) {
          this.hub.emit("refreshed");
        } else {
          this.#begin();
        }
      })
    );
  }
  #loadStyles() {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.type = "text/css";
    link.href = `${this.settings.content}/style.css?${queryOf({ a: this.visitor.product })}`;
    if (this.settings.is("crossOriginStyle")) {
      link.crossOrigin = "anonymous";
    }
    document.head.append(link);
    this.signal.addEventListener("abort", () => link.remove(), { once: true });
  }
  /** What the listeners of the page work with. */
  #observed() {
    const { features, settings, signal, visitor } = this;
    return {
      autocapture: this.#context.autocapture,
      cipher: this.cipher,
      elements: new Elements(settings, this.addresses),
      features,
      onLead: this.leadForm,
      run: this.run,
      settings,
      signal,
      tracker: this,
      visitor,
    };
  }
  #begin() {
    const { signal: run } = this.run;
    this.#loadStyles();
    this.visitor.start();
    this.#context.onState("on", this);
    this.#settleIn(run);
  }
  /** Watch the page, unless a call that waited has ended PX or refused. */
  #settleIn(run: AbortSignal) {
    if (this.signal.aborted) {
      return;
    }
    if (this.isRefused) {
      this.#pending = () => this.#settleIn(run);
      return;
    }
    const { features, settings, tracker, visitor } = this;
    if (run.aborted) {
      // The refusal has deleted the visitor.
      visitor.start();
    }
    const resume = this.engagements.arrive();
    const context = this.#observed();
    observeInteractions(context);
    observePages(context);
    tracker.release();
    if (this.signal.aborted) {
      return;
    }
    features.start();
    this.hub.emit("started");
    if (settings.isEnabled("page")) {
      this.track({ type: "pageview" });
    }
    if (!this.signal.aborted) {
      resume();
    }
  }
  /** Fetch the settings again once PX knows who the visitor is. */
  #refetch() {
    const work = async () => {
      const answer = await this.#configuration(true);
      if (answer) {
        this.#apply(answer.value, true);
        this.hub.emit("identifyConfigRefetched");
      }
    };
    void work();
  }
  #onIdentified({ ai }: Fields) {
    const { hub, tracker, visitor } = this;
    visitor.raiseType(visitorType.user);
    const isNew = visitor.assign(
      isPresent(ai) ? String(ai) : undefined,
      visitorType.user
    );
    if (!isNew) {
      hub.emit("identified");
      tracker.endHold();
      return;
    }
    hub.emit("newUser");
    hub.emit("identified");
    tracker.send({
      onAnswer: () => {
        tracker.endHold();
        this.#refetch();
      },
      type: "sessionInitialized",
    });
  }
  identify(
    user: PxArgument,
    account?: PxArgument,
    context?: PxArgument,
    security?: PxArgument
  ) {
    const isRefused =
      this.isFramed && !this.settings.is("enableIdentifyFromIFrame");
    if (!this.isOn || isRefused) {
      return;
    }
    if (!this.isFramed) {
      this.hub.emit("identifying");
    }
    const mapped = segmentIdentity(user, account, context);
    if (mapped?.isGroup) {
      this.#identifyLater(mapped.user ?? user, mapped.account ?? account);
      return;
    }
    const person = recordOf(mapped ? mapped.user : user);
    const company = dataOf(mapped ? mapped.account : account);
    if (isBlank(isPresent(person.id) ? String(person.id) : "")) {
      return;
    }
    const { checksum, nonceKey } = recordOf(security);
    const properties: Fields = { usf: userOf(person, company) };
    if (isRecord(company)) {
      properties.acf = accountOf(company);
    }
    if (!isBlank(checksum)) {
      properties.payloadChecksum = checksum;
    }
    if (!isBlank(nonceKey)) {
      properties.nonceKey = nonceKey;
    }
    if (this.#link) {
      this.track({ properties, type: "identify" });
    } else {
      this.#identifyWith(properties);
    }
  }
  #identifyWith(properties: Fields) {
    this.tracker.track({
      onAnswer: (answer) => this.#onIdentified(answer),
      properties,
      type: "identify",
    });
    this.tracker.hold();
  }
  /** A group call of Segment waits up to 1.5 seconds for its user. */
  #identifyLater(user: PxArgument, account: PxArgument) {
    const wait = 250;
    let waited = 0;
    const { signal: run } = this.run;
    const check = () => {
      if (this.visitor.isUser || waited >= wait * 6) {
        this.identify(user, account);
        return;
      }
      waited += wait;
      later(run, wait, check);
    };
    check();
  }
  trackCustom(name: Value, properties: Value) {
    if (isBlank(name)) {
      return;
    }
    const values = isRecord(properties) ? shortened(properties) : undefined;
    this.track(
      name === "feature"
        ? { properties: values, type: "feature" }
        : { name: String(name), properties: values, type: "custom" }
    );
  }
  setUser(user: Fields) {
    if (this.visitor.isUser && !this.isFramed) {
      this.tracker.track({
        properties: { usf: userOf(user) },
        type: "setAttribute",
      });
    }
    this.hub.emit("set", "user");
  }
  lead(email: Value, fields: PxArgument) {
    const userData = isRecord(fields) ? userOf(fields) : undefined;
    if (this.#link) {
      this.#link.send(names.lead, { email, source: "API", userData });
    } else {
      this.#leadWith(email, userData);
    }
  }
  #leadWith(email: Value, userData?: Fields) {
    const usf = {
      ...userData,
      usem: email,
      ...Object.fromEntries([["ls", "API"]]),
    };
    this.tracker.track({
      onAnswer: ({ ai }) =>
        this.visitor.assign(String(ai ?? ""), visitorType.lead),
      properties: { usf },
      type: "lead",
    });
  }
  /** Report that a form names a person. */
  readonly leadForm = (email: string, values: Fields) => {
    if (this.#link) {
      const content = { email, formFields: values, source: "FORM" };
      this.#link.send(names.lead, content);
      return;
    }
    this.visitor.raiseType(visitorType.lead);
    const usf = Object.fromEntries([
      ["usem", email],
      ["ls", "FORM"],
    ]);
    this.tracker.track({
      onAnswer: ({ ai }) =>
        this.visitor.assign(String(ai ?? ""), visitorType.lead),
      properties: { fof: values, usf },
      type: "lead",
    });
  };
  account(details: PxArgument) {
    if (this.addresses.isExcluded()) {
      return;
    }
    this.visitor.ensure();
    this.tracker.pull.noteEvent();
    const acc = JSON.stringify(isRecord(details) ? accountOf(details) : {});
    this.transport.send(`${this.settings.api}/v1/account`, {
      parameters: { ...this.visitor.facts, acc },
    });
  }
  /** Mark a notification as read. */
  notification(id: Value) {
    if (this.signal.aborted) {
      return;
    }
    const image = new Image(1, 1);
    const parameters = { ...this.visitor.facts, ni: id, ns: 1 };
    image.src = `${this.settings.api}/v1/notification/state?${queryOf(parameters)}`;
  }
  /** What PX says about the page outside of events. */
  webContext(): Fields {
    const page = this.addresses.mask(addressOf(window.location), {
      title: document.title,
    });
    return Object.fromEntries([
      ["sc", page.scheme],
      ["ho", page.host],
      ["pa", decoded(page.path)],
      ["q", decoded(page.query)],
      ["ha", decoded(page.hash)],
      ["sch", window.innerHeight],
      ["scw", window.innerWidth],
      ["pt", page.title],
    ]);
  }
  feedback(details: Fields) {
    this.visitor.ensure();
    const { category, description, kcId, labels, subject } = details;
    const texts = Object.entries({ category, description, subject })
      .filter(([, value]) => !isBlank(value))
      .toSorted(
        ([first], [second]) =>
          ["category", "subject", "description"].indexOf(first) -
          ["category", "subject", "description"].indexOf(second)
      );
    const tags = listOf(labels);
    const body = withCacheKey(
      Object.fromEntries([
        ...Object.entries(this.visitor.facts),
        ...Object.entries(this.webContext()),
        ["et", "feedback"],
        ...texts,
        ...(tags.length > 0 ? [["labels", tags]] : []),
      ])
    );
    const parameters: Fields = { p: this.visitor.product };
    if (!isBlank(kcId)) {
      parameters.kcid = kcId;
    }
    this.transport.send(`${this.settings.api}/v1/feedback`, {
      body,
      isJson: true,
      parameters,
    });
  }
  /** Forget the visitor and take down what is shown. */
  reset() {
    if (this.#link) {
      return;
    }
    this.recording.stop();
    this.visitor.clear();
    this.engagements.clear();
    this.hub.emit("reset");
  }
  /** The switch of PX. The page turns it off when its visitor refuses. */
  enableTag(isEnabled: Value) {
    if (isPresent(isEnabled) && !isEnabled && !this.isFramed) {
      this.refuse();
      return;
    }
    this.settings.force("enableTag", isEnabled);
    if (!this.isOn) {
      this.#link?.forget();
    }
    this.permit();
  }
  /** Stop everything and delete what PX keeps, until the next grant. */
  refuse() {
    this.settings.isRefused = true;
    this.run.end();
    this.recording.discard();
    this.tracker.forget();
    this.engagements.refuse();
    this.hub.emit("reset");
    eraseVisitor(this.#config);
  }
  /** Go on after a refusal, with a new visitor. */
  permit() {
    if (!this.isRefused) {
      return;
    }
    this.settings.isRefused = false;
    this.run.renew();
    const pending = this.#pending;
    this.#pending = undefined;
    pending?.();
  }
  /** Continue with another product key and a new visitor. */
  useProduct(product: string, config: PxConfig) {
    if (product === this.visitor.product) {
      return;
    }
    this.#config = config;
    this.#context.onState("loading", this);
    this.tracker.pause();
    this.visitor.product = product;
    this.visitor.facts.p = product;
    this.transport.product = product;
    this.visitor.clear();
    this.engagements.clear(false);
    forgetTexts();
    this.hub.emit("reset");
    this.settings.applyPage(config);
    this.#prepare(() => {
      this.visitor.start(product);
      this.tracker.release();
      this.#context.onState("on", this);
    });
  }
  async flush() {
    this.tracker.batches.flush();
    this.recording.flush();
    await this.transport.settled();
  }
}
