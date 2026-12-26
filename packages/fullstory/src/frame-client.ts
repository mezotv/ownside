import {
  fieldsOf,
  isFields,
  isNumber,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { messages } from "./api-types.js";
import type { Call } from "./api-types.js";
import { alwaysAnswered } from "./commands.js";
import {
  createEnvironment,
  defaultNamespace,
  describeEnvironment,
} from "./environment.js";
import type { Environment, EnvironmentOptions } from "./environment.js";
import { commands, post, readMessage } from "./frame-messages.js";
import type { FrameMessage } from "./frame-messages.js";
import { readableOrigin, readOrigins } from "./frame-origins.js";
import { initRules, readInitConfig } from "./init-config.js";
import { JoinedPage } from "./joined-page.js";
import type { Invitation } from "./joined-page.js";
import type { Runner } from "./runner.js";
import { Server } from "./server.js";
import { describeSession } from "./session-link.js";
import type { Session } from "./session-link.js";
import { parseSettings } from "./settings.js";
import type { View } from "./view.js";

const readInvitation = ([
  id,
  parents,
  startedAt,
  _scheme,
  _script,
  app,
  organization,
  init,
  reply,
  consent,
  earliest,
]: Value[]): Invitation => ({
  app: textOf(app),
  consent: consent === true,
  earliest: numberOf(earliest) ?? 0,
  id: numberOf(id) ?? 0,
  init: readInitConfig(init),
  organization: textOf(organization) ?? "",
  parents: listOf(parents).filter(isNumber),
  reply: fieldsOf(reply),
  settings: isFields(reply) ? parseSettings(reply) : undefined,
  startedAt: numberOf(startedAt),
});

const sessionOf = (
  { organization, reply }: Invitation,
  flags: Fields
): Session => ({
  canLink: flags.GetCurrentSession === true,
  isNewSession: reply.IsNewSession === true,
  organization,
  pageId: textOf(reply.PageIntId) ?? "",
  pageStart: numberOf(reply.PageStart),
  sessionId: textOf(reply.SessionIntId) ?? "",
  userId: textOf(reply.UserIntId) ?? "",
  version: flags.UseClientSideId ? "v2" : "v1",
});

/** What a page of another origin may decide: which session the events of this page join. */
const sessionFields = [
  "IsNewSession",
  "PageIntId",
  "PageStart",
  "SessionIntId",
  "UserIntId",
];

/**
 * Keep the place and the session of an invitation, and record by the rules of this page. More
 * rules for attributes only hide more, so they stay. Consent of another page does not count here.
 */
export const restrictInvitation = (
  invitation: Invitation,
  own: Fields
): Invitation => {
  const { init, reply } = invitation;
  const session = Object.fromEntries(
    sessionFields.map((name) => [name, reply[name]])
  );
  return {
    ...invitation,
    app: undefined,
    consent: false,
    init: init && { env: {}, rules: init.rules },
    reply: { ...own, ...session },
    settings: parseSettings(own),
  };
};

/**
 * Wait for the page around this frame and join its recording. Only a page that this one can read,
 * or whose origin the site names, may ask for the recording and receives it.
 */
export class FrameConductor implements Runner {
  readonly #options: EnvironmentOptions;
  readonly #origins: ReadonlySet<string>;
  readonly #signal: AbortSignal;
  readonly #view: View;
  #environment: Environment;
  #page: JoinedPage | undefined;
  /** The settings of this page, for as long as they are loading or known. */
  #own: Promise<Fields | undefined> | undefined;
  #queue: Call[];
  #isStopped = false;
  #ran = false;

  constructor(
    options: EnvironmentOptions,
    signal: AbortSignal,
    queue: Call[],
    view: View
  ) {
    this.#options = options;
    this.#environment = createEnvironment(options);
    this.#queue = queue;
    this.#signal = signal;
    this.#view = view;
    const readable = readableOrigin(view.parent);
    this.#origins = new Set([
      ...(readable === undefined ? [] : [readable]),
      ...readOrigins(options.parentOrigins),
    ]);
    view.addEventListener("message", this.#onMessage, { signal });
    view.addEventListener(
      "load",
      () => {
        if (this.#page && this.#page.document !== view.document) {
          this.#restart();
        }
      },
      { signal }
    );
    signal.addEventListener(
      "abort",
      () => {
        this.#page?.discard();
        this.#page = undefined;
        this.#isStopped = true;
        for (const [
          _name,
          _argument,
          _source,
          _resolve,
          reject,
        ] of this.#queue) {
          reject?.(new Error(messages.disabled));
        }
        this.#queue = [];
      },
      { once: true }
    );
    this.#request();
  }

  get page() {
    return this.#page;
  }

  run(call: Call) {
    const [name, _argument, _source, resolve, reject] = call;
    if (this.#page) {
      this.#page.run(call);
    } else if (name === "getConfig") {
      resolve?.({ env: describeEnvironment(this.#environment) });
    } else if (this.#isStopped && reject && !alwaysAnswered.has(name)) {
      reject(new Error(messages.shutdown));
    } else {
      this.#queue.push(call);
    }
  }

  session(format?: Value) {
    return describeSession(this.#environment, this.#page?.session, format);
  }

  #request() {
    const [nearest] = this.#view.location.ancestorOrigins ?? [];
    for (const origin of this.#origins) {
      // Browsers that name the parent save it from messages for the other origins.
      if (nearest === undefined || nearest === origin) {
        post(this.#view.parent, origin, [commands.request]);
      }
    }
  }

  readonly #restart = () => {
    this.#stop();
    this.#isStopped = false;
    this.#request();
  };

  #stop() {
    this.#page?.stop();
    this.#page = undefined;
    this.#isStopped = true;
  }

  readonly #onMessage = (event: MessageEvent) => {
    const { origin, source } = event;
    const isExpected =
      source === this.#view.parent
        ? this.#origins.has(origin)
        : source === this.#view && origin === readableOrigin(this.#view);
    const message = isExpected ? readMessage(event) : undefined;
    if (message) {
      this.#follow(message, origin);
    }
  };

  #follow([command, ...values]: FrameMessage, origin: string) {
    switch (command) {
      case commands.greet: {
        if (!this.#isStopped && this.#page?.id !== values[0]) {
          this.#request();
        }
        break;
      }
      case commands.identify: {
        if (!this.#isStopped) {
          void this.#consider(readInvitation(values), origin);
        }
        break;
      }
      case commands.consent: {
        this.#page?.setConsent(values[0] === true && this.#isOwn(origin));
        break;
      }
      case commands.shutdown: {
        this.#stop();
        break;
      }
      case commands.restart: {
        if (!this.#page) {
          this.#restart();
        }
        break;
      }
      default:
    }
  }

  #isOwn(origin: string) {
    return origin === readableOrigin(this.#view);
  }

  async #loadOwn() {
    const { hosts, organization } = createEnvironment(this.#options);
    this.#own ??= new Server(hosts, this.#signal).settings(
      organization,
      false,
      this.#signal
    );
    const reply = await this.#own;
    if (!reply) {
      this.#own = undefined;
    }
    return reply;
  }

  /** A page of another origin does not choose the account or the privacy rules. */
  async #consider(invitation: Invitation, origin: string) {
    if (this.#isOwn(origin)) {
      this.#join(invitation, origin);
      return;
    }
    const { organization } = this.#options;
    if (!organization || invitation.organization !== organization) {
      return;
    }
    try {
      const own = await this.#loadOwn();
      if (own && !this.#isStopped) {
        this.#join(restrictInvitation(invitation, own), origin);
      }
    } catch {
      // Without its own rules this page must not be recorded.
      this.#own = undefined;
    }
  }

  #join(invitation: Invitation, parentOrigin: string) {
    const { app, id, init, organization, settings } = invitation;
    if (!id || this.#page?.id === id) {
      return;
    }
    if (this.#page) {
      this.#restart();
      return;
    }
    if (!settings) {
      this.#stop();
      return;
    }
    if (init) {
      settings.organization.attributeRules.push(...initRules(init));
    }
    const environment = createEnvironment(
      { ...this.#options, organization, ...(app && { hosts: { app } }) },
      init?.env
    );
    this.#environment = environment;
    const page = new JoinedPage({
      environment,
      invitation,
      isRestart: this.#ran,
      parentOrigin: this.#origins.has(parentOrigin)
        ? parentOrigin
        : ([...this.#origins][0] ?? ""),
      restart: this.#restart,
      session: sessionOf(invitation, settings.flags),
      settings,
      view: this.#view,
    });
    this.#page = page;
    this.#ran = true;
    const calls = this.#queue;
    this.#queue = [];
    for (const call of calls) {
      page.run(call);
    }
  }
}

type Around = Partial<Record<string, (command: string) => Value>>;

/** A page can join if it can read every page up to the top, or one that joins itself. */
export const canJoin = (view: View, namespace = defaultNamespace): boolean => {
  if (view.parent === view) {
    return true;
  }
  try {
    // SAFETY: Each field is checked before its use, and the parent may be of another origin.
    const parent = view.parent as View & Around;
    if (!parent.document) {
      return false;
    }
    const { env } = fieldsOf(parent[namespace]?.("getConfig"));
    const { isOuterScript, runInIframe } = fieldsOf(env);
    return Boolean(isOuterScript || runInIframe) || canJoin(parent, namespace);
  } catch {
    return false;
  }
};
