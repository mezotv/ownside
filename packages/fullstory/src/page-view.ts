import { every, later } from "@ownside/core/client";
import { isText, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { EventEntry, Observation } from "./api-types.js";
import type { Environment } from "./environment.js";
import type { RecordedEvent } from "./events.js";
import { introduction, signatureOf } from "./frame-host.js";
import type { FrameHost } from "./frame-host.js";
import { commands } from "./frame-messages.js";
import type { FrameMessage } from "./frame-messages.js";
import { FramePage } from "./frame-page.js";
import type { IdentityStore } from "./identity.js";
import { initEvent, initRules } from "./init-config.js";
import type { InitConfig } from "./init-config.js";
import { kinds, reasons } from "./kinds.js";
import { Messages } from "./messages.js";
import { firstEvents, pageMarker } from "./page-facts.js";
import { startPage } from "./page-start.js";
import type { StartedPage } from "./page-start.js";
import { Pipeline } from "./pipeline.js";
import { Preview } from "./preview.js";
import { EventQueue } from "./queue.js";
import { rageClicks } from "./rage-clicks.js";
import { Recorder } from "./recorder.js";
import { ResourceUploader } from "./resources.js";
import type { RunningPage } from "./runner.js";
import { SavedBundles } from "./saved-bundles.js";
import { idleQueue, measureQueue } from "./schedule.js";
import type { PageContext } from "./scope.js";
import type { Server } from "./server.js";
import { sessionUrl } from "./session-link.js";
import type { Session } from "./session-link.js";
import { defaultOrganization } from "./settings.js";
import type { Settings } from "./settings.js";
import { recordingVersion } from "./version.js";
import type { View } from "./view.js";
import { isTrusted } from "./watchers/targets.js";

const minute = 60_000;

export interface PageViewOptions {
  environment: Environment;
  identity: IdentityStore;
  /** The page was recorded before. */
  isRestart: boolean;
  onBundle: (observation: Observation) => void;
  server: Server;
  /** Ends when the visitor withdraws consent, unlike the page view itself. */
  signal: AbortSignal;
  split: (reason: number) => void;
  /** The service refuses to record this page. */
  onRefusal: () => void;
  view: View;
}

/** One recording, from the request for a page view until the page view ends. */
export class PageView implements RunningPage {
  readonly messages: Messages;
  readonly queue: EventQueue;
  init: InitConfig | undefined;
  readonly #controller = new AbortController();
  readonly #listeners: ((event: RecordedEvent) => void)[] = [];
  readonly #options: PageViewOptions;
  readonly #preroll = Math.round(performance.now());
  readonly #preview: Preview;
  readonly #saved: SavedBundles;
  readonly #tellers = new Set<(message: FrameMessage) => void>();
  readonly #settingsReply: ReturnType<Server["settings"]>;
  #consent = false;
  #context: PageContext | undefined;
  #embedToken: string | undefined;
  #ended = false;
  #loaded = false;
  #pipeline: Pipeline | undefined;
  #recorder: Recorder | undefined;
  #session: Session | undefined;

  constructor(options: PageViewOptions) {
    const { environment, identity, server } = options;
    const { signal } = this.#controller;
    this.#options = options;
    this.#saved = new SavedBundles(server, options.signal);
    this.queue = new EventQueue(
      signal,
      (events) => this.#pipeline?.add(events),
      (event) => {
        for (const listener of this.#listeners) {
          listener(event);
        }
      }
    );
    this.messages = new Messages(defaultOrganization.maximumConsole, (event) =>
      this.record(event)
    );
    this.#preview = new Preview(identity.cookies, environment.organization);
    this.#settingsReply = server.settings(
      environment.organization,
      this.#preview.active,
      signal
    );
  }

  get session() {
    return this.#session;
  }

  /** What the service knows about the account, once it replied. */
  get settings(): Settings | undefined {
    return this.#context?.settings;
  }

  url(now?: boolean) {
    return sessionUrl(this.#options.environment, this.#session, now);
  }

  record({ Args, Kind, resolve }: EventEntry) {
    this.queue.record(Kind, Args, undefined, resolve);
  }

  /** The number of a node in this recording, or 0. */
  nodeId(node: Value | Node) {
    // SAFETY: The tree only looks the value up, so any other value gives 0.
    return this.#recorder?.scope.tree.id(node as Node) ?? 0;
  }

  /** Resolve to whether the page is recorded. */
  async start(isNewVisitor: boolean) {
    const { environment, identity, server, view } = this.#options;
    const { signal } = this.#controller;
    this.#listenToPage();
    const page = await startPage({
      environment,
      identity,
      isNewVisitor,
      preroll: this.#preroll,
      preview: this.#preview,
      server,
      settingsReply: this.#settingsReply,
      signal,
      view,
    });
    if (!page || signal.aborted) {
      return false;
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    signal.addEventListener("abort", () => resolve(false), { once: true });
    this.#begin(page, () => resolve(true));
    return await promise;
  }

  domReady() {
    this.record({ Args: [], Kind: kinds.domReady });
    this.#recorder?.checkSoon();
  }

  /** The browser completes its timing only after the event, so wait for a moment. */
  load() {
    const run = () => {
      if (!this.#loaded && !this.#controller.signal.aborted) {
        this.#loaded = true;
        this.#recorder?.load();
        this.record({ Args: [], Kind: kinds.load });
        this.#recorder?.checkSoon();
      }
    };
    later(this.#controller.signal, 0, run);
    this.#options.view.requestAnimationFrame(run);
  }

  setConsent(granted: boolean) {
    const { identity } = this.#options;
    const event = { Args: [granted, 1], Kind: kinds.consent };
    identity.consent = granted;
    if (granted) {
      this.record(event);
    }
    this.#consent = granted;
    this.#recorder?.refresh();
    this.queue.flush();
    this.#tellFrames([commands.consent, granted]);
    if (!granted) {
      this.record(event);
    }
  }

  async flush() {
    await this.#pipeline?.settled();
  }

  /** End the page view and send the rest of it. */
  stop(reason: number) {
    if (this.#controller.signal.aborted) {
      return;
    }
    if (this.#recorder) {
      this.#recorder.finish();
      this.#context?.measure.flush();
      this.queue.flush();
      this.#context?.idle.flush();
      this.#tellFrames([commands.shutdown]);
      this.#recorder.stop();
      this.#end(reason);
      this.#pipeline?.flush();
      this.#recorder = undefined;
    }
    this.discard();
  }

  /** End without sending anything, for example because the visitor withdrew consent. */
  discard() {
    this.#pipeline?.stop();
    this.#pipeline = undefined;
    this.#controller.abort();
    this.#tellFrames([commands.shutdown]);
    this.#recorder?.stop();
    this.#recorder = undefined;
  }

  /** Let the page show the element that embeds this session. */
  embed(element: Element) {
    if (this.#embedToken) {
      element.setAttribute("_fs_embed_token", this.#embedToken);
    }
  }

  #begin(page: StartedPage, onStart: () => void) {
    const { identity, server, split, view } = this.#options;
    const { signal } = this.#controller;
    const { account, facts, reply, session, settings } = page;
    const { flags, organization } = settings;
    if (this.init) {
      organization.attributeRules.push(...initRules(this.init));
    }
    this.#session = session;
    this.#embedToken = textOf(reply.EmbedToken);
    this.#consent = identity.consent;
    this.messages.maximum = organization.maximumConsole;
    if (isText(reply.GCLBSubdomain) && reply.GCLBSubdomain) {
      server.useSubdomain(reply.GCLBSubdomain);
    }
    server.compressed =
      Boolean(flags.UseCompression) &&
      "CompressionStream" in view &&
      "TextEncoderStream" in view;
    const pipeline = new Pipeline({
      cookies: identity.cookies,
      flags,
      ids: session,
      marker: pageMarker(facts, account, {
        appKeyHash: identity.current.appKeyHash,
        isNewSession: session.isNewSession,
        pageStart: page.pageStart,
        preview: Boolean(reply.PreviewMode),
      }),
      onBundle: this.#options.onBundle,
      onRefusal: this.#options.onRefusal,
      queue: this.queue,
      referrer: facts.referrer,
      reply,
      saved: this.#saved,
      server,
      signal,
      split,
    });
    this.#pipeline = pipeline;
    this.#listeners.push(pipeline.onEvent);
    if (page.reason) {
      this.record({ Args: [page.reason], Kind: kinds.sessionReason });
    }
    const recorder = this.#record(page);
    this.#preview.save();
    this.queue.recordFirst(
      firstEvents(facts, view, this.#consent, recorder.scope.scrub)
    );
    this.#describe(page);
    pipeline.start(() => {
      const { compatMode, scrollingElement } = view.document;
      this.#context?.measure.add(() =>
        this.record({
          Args: [this.nodeId(scrollingElement), compatMode],
          Kind: kinds.scrollingElement,
        })
      );
      if (this.#options.isRestart) {
        this.#tellFrames([commands.restart]);
      }
      onStart();
    });
    if (flags.UseClientSideId) {
      this.#keepActivity(pipeline);
    }
  }

  /** The events that the replay needs before those of the recorder. */
  #describe({ account, discardedUid, facts }: StartedPage) {
    if (discardedUid) {
      this.record({ Args: [discardedUid], Kind: kinds.discardedSession });
    }
    this.record({ Args: [recordingVersion], Kind: kinds.version });
    this.record({ Args: [facts.width, facts.height], Kind: kinds.size });
    if (account.sessionUid) {
      const properties = JSON.stringify({ uid: account.sessionUid });
      this.record({
        Args: ["session", properties, undefined, 2, "{}"],
        Kind: kinds.variables,
      });
    }
    this.#noteVisibility();
    if (this.init) {
      this.record(initEvent(this.init));
    }
  }

  /** What frames need from this page view, and what they give to it. */
  #frames(
    { reply, session }: StartedPage,
    contextOf: () => PageContext
  ): FrameHost {
    const { environment } = this.#options;
    const { app, edge } = environment.hosts;
    const { init, queue } = this;
    const { isNewSession, organization, pageId, pageStart } = session;
    const known = {
      ...reply,
      IsNewSession: isNewSession,
      PageIntId: pageId,
      PageStart: pageStart,
      SessionIntId: session.sessionId,
      UserIntId: session.userId,
    };
    return {
      create: (view, place) => {
        const frame = new FramePage({
          init,
          intercept: this.#intercept,
          page: contextOf(),
          place,
          queue,
          session,
          view,
        });
        frame.offerApi();
        return frame;
      },
      endPreview: () => this.#preview.clear(),
      forward: (events) => queue.forward(events),
      introduce: () =>
        introduction({
          app,
          consent: this.#consent,
          edge,
          init,
          organization,
          queue,
          reply: known,
        }),
      signature: signatureOf(session),
      tellers: this.#tellers,
    };
  }

  readonly #intercept = (listener: (event: RecordedEvent) => void) => {
    this.#listeners.push(listener);
  };

  #tellFrames(message: FrameMessage) {
    for (const tell of this.#tellers) {
      tell(message);
    }
  }

  #record(page: StartedPage) {
    const { settings } = page;
    const { environment, server, view } = this.#options;
    const { signal } = this.#controller;
    const hasConsent = () => this.#consent;
    const context: PageContext = {
      get consent() {
        return hasConsent();
      },
      environment,
      frames: this.#frames(page, () => context),
      idle: idleQueue(view, signal),
      measure: measureQueue(view, signal),
      messages: this.messages,
      resources: new ResourceUploader({
        enabled: Boolean(settings.flags.ResourceUploading),
        organization: environment.organization,
        record: (kind, args) => this.queue.record(kind, args),
        server,
        signal,
      }),
      save: () => this.#pipeline?.save(),
      settings,
      split: this.#options.split,
    };
    this.#context = context;
    const recorder = new Recorder({
      intercept: this.#intercept,
      page: context,
      queue: this.queue,
      view,
    });
    this.#recorder = recorder;
    if (this.#loaded) {
      recorder.load();
    }
    this.messages.clean = recorder.scope.scrub.log;
    if (settings.flags.ClientSideRageClick) {
      this.#listeners.push(
        rageClicks({
          nodeOf: (id) => recorder.scope.tree.byId(id)?.node,
          sessionUrl: (now) => this.url(now),
          settings,
        })
      );
    }
    return recorder;
  }

  /** The next page continues the session only if the visitor was active a short time ago. */
  #keepActivity(pipeline: Pipeline) {
    let written = 0;
    every(this.#controller.signal, 5 * minute, () => {
      const { lastActivity } = pipeline;
      if (lastActivity !== written) {
        written = lastActivity;
        this.#options.identity.lastActivity = lastActivity;
      }
    });
  }

  #end(reason: number) {
    if (!this.#ended) {
      this.#ended = true;
      this.record({ Args: [reason], Kind: kinds.unload });
      this.#pipeline?.save();
    }
  }

  #noteVisibility() {
    const { visibilityState } = this.#options.view.document;
    this.record({ Args: [visibilityState], Kind: kinds.visibility });
    if (visibilityState === "hidden" && !this.#ended) {
      this.#pipeline?.save();
    }
  }

  #listenToPage() {
    const { view } = this.#options;
    const { signal } = this.#controller;
    view.addEventListener(
      "pageshow",
      (event) => {
        this.#pipeline?.check();
        if (event.persisted && isTrusted(event)) {
          this.record({ Args: [2], Kind: kinds.pageCache });
        }
      },
      { signal }
    );
    view.addEventListener(
      "pagehide",
      (event) => {
        if (!isTrusted(event)) {
          return;
        }
        if (event.persisted) {
          this.record({ Args: [1], Kind: kinds.pageCache });
          this.#pipeline?.save();
        } else {
          this.#end(reasons.unload);
        }
      },
      { signal }
    );
    view.addEventListener(
      "visibilitychange",
      () => {
        if (this.#recorder) {
          this.#noteVisibility();
        }
      },
      { signal }
    );
  }
}
