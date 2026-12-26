import type { ExceptionItem, ExceptionProperties } from "./thrown.js";
import type { Properties } from "./values.js";

/** Matches the level names that Sentry uses. */
export type SentryLevel =
  | "debug"
  | "error"
  | "fatal"
  | "info"
  | "log"
  | "warning";
export interface SentryException extends Properties {
  type?: string;
  value?: string;
  stacktrace?: { frames?: Properties[] };
}
/** The part of a Sentry event that PostHog reads. */
export interface SentryEvent {
  event_id?: string;
  exception?: { values?: SentryException[] };
  level?: SentryLevel;
  message?: string;
  tags?: Properties;
}
export interface SentryOptions {
  /** Organization slug and project ID add a link to the Sentry issue. */
  organization?: string;
  projectId?: number;
  /** Defaults to https://sentry.io/organizations/ */
  prefix?: string;
  /** Levels to forward, or "*" for all. Defaults to errors only. */
  severityAllowList?: SentryLevel[] | "*";
  /** Set to false to add links to Sentry without sending the error to PostHog. */
  sendExceptionsToPostHog?: boolean;
}
export interface SentryLinks {
  person: string;
  /** Present once this session has a recording. */
  replay: string | undefined;
}
export interface SentrySource {
  links: () => SentryLinks | undefined;
  send: (exception: ExceptionProperties) => void;
}

const describe = (
  event: SentryEvent,
  options: SentryOptions
): ExceptionProperties => {
  const values = event.exception?.values ?? [];
  const [first] = values;
  const message = first?.value || event.message;
  const { organization, prefix, projectId } = options;
  const properties: ExceptionProperties = {
    $exception_level: event.level,
    // SAFETY: PostHog accepts Sentry's exceptions, which may lack some fields.
    $exception_list: values.map((item) => ({
      ...item,
      stacktrace: item.stacktrace && {
        ...item.stacktrace,
        frames: (item.stacktrace.frames ?? []).map((frame) => ({
          ...frame,
          platform: "web:javascript",
        })),
        type: "raw",
      },
    })) as ExceptionItem[],
    $exception_message: message,
    $exception_type: first?.type,
    $sentry_event_id: event.event_id,
    $sentry_exception: event.exception && { ...event.exception },
    $sentry_exception_message: message,
    $sentry_exception_type: first?.type,
    $sentry_tags: event.tags,
  };
  if (organization && projectId) {
    const base = prefix || "https://sentry.io/organizations/";
    properties.$sentry_url = `${base}${organization}/issues/?project=${projectId}&query=${event.event_id}`;
  }
  return properties;
};

/** Create a Sentry event processor that links both products. */
export const createSentryProcessor =
  (source: SentrySource, options: SentryOptions = {}) =>
  <Event extends SentryEvent>(event: Event): Event => {
    const {
      sendExceptionsToPostHog: forwards = true,
      severityAllowList: levels = ["error"],
    } = options;
    const links = source.links();
    const allowed =
      levels === "*" || (event.level && levels.includes(event.level));
    if (!links || !allowed) {
      return event;
    }
    event.tags ??= {};
    event.tags["PostHog Person URL"] = links.person;
    if (links.replay) {
      event.tags["PostHog Recording URL"] = links.replay;
    }
    if (forwards) {
      source.send(describe(event, options));
    }
    return event;
  };
