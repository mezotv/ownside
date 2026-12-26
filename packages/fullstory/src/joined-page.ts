import type { Fields, Value } from "@ownside/core/values";

import type { Call } from "./api-types.js";
import type { Environment } from "./environment.js";
import { writeEvent } from "./events.js";
import type { RecordedEvent } from "./events.js";
import { introduction, signatureOf } from "./frame-host.js";
import type { FrameHost } from "./frame-host.js";
import { commands, post } from "./frame-messages.js";
import { FramePage } from "./frame-page.js";
import type { InitConfig } from "./init-config.js";
import { reasons } from "./kinds.js";
import { Messages } from "./messages.js";
import { EventQueue } from "./queue.js";
import { ResourceUploader } from "./resources.js";
import type { RunningPage } from "./runner.js";
import { idleQueue, measureQueue } from "./schedule.js";
import type { PageContext } from "./scope.js";
import { Server } from "./server.js";
import type { Session } from "./session-link.js";
import type { Settings } from "./settings.js";
import type { View } from "./view.js";

/** The place and the settings that the page around the frame sends. */
export interface Invitation {
  app: string | undefined;
  consent: boolean;
  earliest: number;
  id: number;
  init: InitConfig | undefined;
  organization: string;
  parents: number[];
  reply: Fields;
  settings: Settings | undefined;
  startedAt: number | undefined;
}

const ignore = () => {
  // Each frame counts and records its own messages.
};

interface JoinOptions {
  isRestart: boolean;
  environment: Environment;
  invitation: Invitation;
  /** The origin of the page around this one, which alone receives the recording. */
  parentOrigin: string;
  restart: () => void;
  session: Session;
  settings: Settings;
  view: View;
}

/** Record this frame and send its events to the page around it. */
export class JoinedPage implements RunningPage {
  readonly id: number;
  readonly session: Session;
  readonly document: Document;
  readonly #controller = new AbortController();
  readonly #frame: FramePage;
  readonly #host: FrameHost;
  readonly #listeners: ((event: RecordedEvent) => void)[] = [];
  readonly #queue: EventQueue;
  #consent: boolean;

  constructor({
    environment,
    invitation,
    isRestart,
    parentOrigin,
    restart,
    session,
    settings,
    view,
  }: JoinOptions) {
    const { signal } = this.#controller;
    const { consent, earliest, id, init, parents, reply, startedAt } =
      invitation;
    const place = { FId: id, PIds: parents };
    const signature = signatureOf(session);
    this.id = id;
    this.session = session;
    this.document = view.document;
    this.#consent = consent;
    const queue = new EventQueue(
      signal,
      (events) =>
        post(view.parent, parentOrigin, [
          commands.events,
          events.map(writeEvent),
          signature,
        ]),
      (event) => {
        for (const listener of this.#listeners) {
          listener(event);
        }
      },
      { earliest, ...(startedAt !== undefined && { startedAt }) }
    );
    this.#queue = queue;
    const hasConsent = () => this.#consent;
    const intercept = (listener: (event: RecordedEvent) => void) => {
      this.#listeners.push(listener);
    };
    const context: PageContext = {
      get consent() {
        return hasConsent();
      },
      environment,
      frames: {
        create: (inner, innerPlace) => {
          const page = new FramePage({
            init,
            intercept,
            page: context,
            place: innerPlace,
            queue,
            session,
            view: inner,
          });
          page.offerApi();
          return page;
        },
        endPreview: () =>
          post(view.parent, parentOrigin, [commands.endPreview]),
        forward: (events) => queue.forward(events),
        introduce: () =>
          introduction({
            app: environment.hosts.app,
            consent: this.#consent,
            edge: environment.hosts.edge,
            init,
            organization: environment.organization,
            queue,
            reply,
          }),
        signature,
        tellers: new Set(),
      },
      idle: idleQueue(view, signal),
      measure: measureQueue(view, signal),
      messages: new Messages(settings.organization.maximumConsole, ignore),
      resources: new ResourceUploader({
        enabled: Boolean(settings.flags.ResourceUploading),
        organization: environment.organization,
        record: (kind, args) => queue.record(kind, args, place),
        server: new Server(environment.hosts, signal),
        signal,
      }),
      save: () => queue.flush(),
      settings,
      split: restart,
    };
    this.#host = context.frames;
    this.#frame = new FramePage({
      init,
      intercept,
      isRestart,
      page: context,
      place,
      queue,
      session,
      view,
    });
    queue.start(() => this.#frame.commands.announceStart());
  }

  // oxlint-disable-next-line require-await -- The page view of a top window waits for an upload.
  async flush() {
    this.#queue.flush();
  }

  nodeId(node: Value | Node) {
    return this.#frame.nodeId(node);
  }

  record(event: Parameters<RunningPage["record"]>[0]) {
    this.#frame.record(event);
  }

  run(call: Call) {
    this.#frame.commands.run(call);
  }

  setConsent(granted: boolean) {
    this.#consent = granted;
    this.#frame.setConsent(granted);
    for (const tell of this.#host.tellers) {
      tell([commands.consent, granted]);
    }
  }

  stop() {
    this.#queue.flush();
    for (const tell of this.#host.tellers) {
      tell([commands.shutdown]);
    }
    this.#frame.stop(reasons.frame);
    this.#queue.flush();
    this.#controller.abort();
  }

  /** The visitor withdrew consent, so nothing more may be sent. */
  discard() {
    this.#controller.abort();
    this.#frame.stop();
  }
}
