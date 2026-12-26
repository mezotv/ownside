import { isCallable } from "@ownside/core/callable";

import type { Client } from "./client.js";
import { hexId, wallSeconds } from "./clock.js";
import { objectOf, inspect, member, mergeLevels, shorten } from "./detail.js";
import type { Detail, Loose, Primitive } from "./detail.js";
import type {
  Attachment,
  Attributes,
  Breadcrumb,
  CaptureContext,
  Contexts,
  EventHint,
  EventProcessor,
  ProcessingMetadata,
  Propagation,
  ScopeContext,
  SentryEvent,
  Severity,
  User,
} from "./events.js";
import type { Template } from "./normalize.js";
import type { Span } from "./quiet-span.js";
import { updateSession } from "./session.js";
import type { Session } from "./session.js";

export type Capture = CaptureContext | ((scope: Scope) => ScopeContext | Scope);

const blankUser: User = {
  email: undefined,
  id: undefined,
  ip_address: undefined,
  username: undefined,
};

export interface ScopeData {
  breadcrumbs: Breadcrumb[];
  attachments: Attachment[];
  contexts: Contexts;
  tags: Record<string, Primitive>;
  attributes: Attributes;
  extra: Loose;
  user: User;
  level: Severity | undefined;
  fingerprint: string[];
  eventProcessors: EventProcessor[];
  propagationContext: Propagation;
  sdkProcessingMetadata: ProcessingMetadata;
  transactionName: string | undefined;
  conversationId: string | undefined;
}

const emptyData = (): ScopeData => ({
  attachments: [],
  attributes: {},
  breadcrumbs: [],
  contexts: {},
  conversationId: undefined,
  eventProcessors: [],
  extra: {},
  fingerprint: [],
  level: undefined,
  propagationContext: { sampleRand: Math.random(), traceId: hexId() },
  sdkProcessingMetadata: {},
  tags: {},
  transactionName: undefined,
  user: {},
});

/** Data that applies to every event captured while the scope is current. */
export class Scope {
  #data = emptyData();
  #client: Client | undefined;
  #session: Session | undefined;
  #lastEventId: string | undefined;
  #listeners: ((scope: Scope) => void)[] = [];
  #notifying = false;
  /** The active span. Clones inherit it. */
  span: Span | undefined;
  /** True while suppressTracing runs. */
  tracingSuppressed = false;

  clone() {
    const copy = new Scope();
    const data = this.#data;
    copy.#data = {
      ...data,
      attachments: [...data.attachments],
      attributes: { ...data.attributes },
      breadcrumbs: [...data.breadcrumbs],
      contexts: { ...data.contexts },
      eventProcessors: [...data.eventProcessors],
      extra: { ...data.extra },
      propagationContext: { ...data.propagationContext },
      sdkProcessingMetadata: { ...data.sdkProcessingMetadata },
      tags: { ...data.tags },
    };
    const flags = member(inspect(data.contexts.flags), "values");
    if (Array.isArray(flags)) {
      copy.#data.contexts.flags = { values: [...flags] };
    }
    copy.#client = this.#client;
    copy.#session = this.#session;
    copy.#lastEventId = this.#lastEventId;
    copy.span = this.span;
    copy.tracingSuppressed = this.tracingSuppressed;
    return copy;
  }

  #change(update: Partial<ScopeData>) {
    this.#data = { ...this.#data, ...update };
    if (!this.#notifying) {
      this.#notifying = true;
      for (const listener of this.#listeners) {
        listener(this);
      }
      this.#notifying = false;
    }
    return this;
  }

  setClient(client: Client | undefined) {
    this.#client = client;
  }
  getClient() {
    return this.#client;
  }
  setLastEventId(id: string | undefined) {
    this.#lastEventId = id;
  }
  lastEventId() {
    return this.#lastEventId;
  }
  addScopeListener(listener: (scope: Scope) => void) {
    this.#listeners.push(listener);
  }
  addEventProcessor(processor: EventProcessor) {
    this.#data.eventProcessors.push(processor);
    return this;
  }
  setUser(user: User | null) {
    if (this.#session) {
      updateSession(this.#session, { user });
    }
    return this.#change({ user: user ?? blankUser });
  }
  getUser() {
    return this.#data.user;
  }
  setConversationId(id: string | null | undefined) {
    return this.#change({ conversationId: id || undefined });
  }
  setTags(tags: Record<string, Primitive>) {
    return this.#change({ tags: { ...this.#data.tags, ...tags } });
  }
  setTag(key: string, value: Primitive) {
    return this.setTags({ [key]: value });
  }
  setAttributes(attributes: Attributes) {
    return this.#change({
      attributes: { ...this.#data.attributes, ...attributes },
    });
  }
  setAttribute(key: string, value: Detail) {
    return this.setAttributes({ [key]: value });
  }
  removeAttribute(key: string) {
    const { [key]: removed, ...attributes } = this.#data.attributes;
    return removed === undefined ? this : this.#change({ attributes });
  }
  setExtras(extra: Loose) {
    return this.#change({ extra: { ...this.#data.extra, ...extra } });
  }
  setExtra(key: string, value: Detail) {
    return this.setExtras({ [key]: value });
  }
  setFingerprint(fingerprint: string[]) {
    return this.#change({ fingerprint });
  }
  setLevel(level: Severity) {
    return this.#change({ level });
  }
  setTransactionName(name: string | undefined) {
    return this.#change({ transactionName: name });
  }
  setContext(key: string, context: Loose | null) {
    const { [key]: _previous, ...contexts } = this.#data.contexts;
    if (context) {
      contexts[key] = context;
    }
    return this.#change({ contexts });
  }
  setSession(session?: Session) {
    this.#session = session;
    return this.#change({});
  }
  getSession() {
    return this.#session;
  }

  /** Merge another scope or plain scope values into this one. */
  update(capture?: Capture) {
    if (!capture) {
      return this;
    }
    let source = capture;
    if (isCallable(source)) {
      const choose: (scope: Scope) => ScopeContext | Scope = objectOf(source);
      source = objectOf(choose(this));
    }
    const values: ScopeContext =
      "getScopeData" in source ? source.getScopeData() : objectOf(source);
    const data = this.#data;
    const { fingerprint, user } = values;
    this.#data = {
      ...data,
      attributes: { ...data.attributes, ...values.attributes },
      contexts: { ...data.contexts, ...values.contexts },
      conversationId: values.conversationId || data.conversationId,
      extra: { ...data.extra, ...values.extra },
      fingerprint: fingerprint?.length ? fingerprint : data.fingerprint,
      level: values.level ?? data.level,
      propagationContext: values.propagationContext ?? data.propagationContext,
      tags: { ...data.tags, ...values.tags },
      user: user && Object.keys(user).length > 0 ? user : data.user,
    };
    return this;
  }

  addBreadcrumb(breadcrumb: Breadcrumb, limit = 100) {
    if (limit <= 0) {
      return this;
    }
    const entry: Breadcrumb = { timestamp: wallSeconds(), ...breadcrumb };
    if (breadcrumb.message) {
      entry.message = shorten(breadcrumb.message, 2048);
    }
    return this.#change({
      breadcrumbs: [...this.#data.breadcrumbs, entry].slice(-limit),
    });
  }
  getLastBreadcrumb() {
    return this.#data.breadcrumbs.at(-1);
  }
  clearBreadcrumbs() {
    return this.#change({ breadcrumbs: [] });
  }
  addAttachment(attachment: Attachment) {
    this.#data.attachments.push(attachment);
    return this;
  }
  clearAttachments() {
    this.#data.attachments = [];
    return this;
  }
  getScopeData() {
    return { ...this.#data };
  }
  setSDKProcessingMetadata(metadata: ProcessingMetadata) {
    this.#data.sdkProcessingMetadata = mergeLevels(
      this.#data.sdkProcessingMetadata,
      metadata
    );
    return this;
  }
  setPropagationContext(propagation: Propagation) {
    this.#data.propagationContext = propagation;
    return this;
  }
  getPropagationContext() {
    return this.#data.propagationContext;
  }

  captureException<Thrown>(exception: Thrown, hint?: EventHint) {
    const id = hint?.event_id || hexId();
    const thrown = inspect(exception);
    this.#client?.captureException(
      thrown,
      {
        originalException: thrown,
        syntheticException: new Error("Sentry syntheticException"),
        ...hint,
        event_id: id,
      },
      this
    );
    return id;
  }
  captureMessage(
    message: string | Template,
    level?: Severity,
    hint?: EventHint
  ) {
    const id = hint?.event_id || hexId();
    this.#client?.captureMessage(
      message,
      level,
      {
        originalException: message,
        syntheticException: new Error(String(message)),
        ...hint,
        event_id: id,
      },
      this
    );
    return id;
  }
  captureEvent(event: SentryEvent, hint?: EventHint) {
    const id = event.event_id || hint?.event_id || hexId();
    this.#client?.captureEvent(event, { ...hint, event_id: id }, this);
    return id;
  }
}

/** Combine scopes from the least to the most specific. */
export const combineScopes = (scopes: (Scope | undefined)[]) => {
  let result = emptyData();
  for (const scope of scopes) {
    if (scope) {
      const next = scope.getScopeData();
      result = {
        attachments: [...result.attachments, ...next.attachments],
        attributes: { ...result.attributes, ...next.attributes },
        breadcrumbs: [...result.breadcrumbs, ...next.breadcrumbs],
        contexts: { ...result.contexts, ...next.contexts },
        conversationId: next.conversationId ?? result.conversationId,
        eventProcessors: [...result.eventProcessors, ...next.eventProcessors],
        extra: { ...result.extra, ...next.extra },
        fingerprint: [...result.fingerprint, ...next.fingerprint],
        level: next.level ?? result.level,
        propagationContext: {
          ...result.propagationContext,
          ...next.propagationContext,
        },
        sdkProcessingMetadata: mergeLevels(
          result.sdkProcessingMetadata,
          next.sdkProcessingMetadata
        ),
        tags: { ...result.tags, ...next.tags },
        transactionName: next.transactionName ?? result.transactionName,
        user: { ...result.user, ...next.user },
      };
    }
  }
  return result;
};
