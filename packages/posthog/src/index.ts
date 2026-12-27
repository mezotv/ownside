import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { PostHog } from "./client.js";
import type { InitOptions } from "./options.js";
import { drainStub } from "./queue-stub.js";
import type { Stub } from "./queue-stub.js";
import { SentryIntegration } from "./sentry-integration.js";

export type { PostHog } from "./client.js";
export type {
  OptInOptions,
  PublicMessages,
  ReplayUrlOptions,
} from "./client.js";
export type { CaptureOptions } from "./host.js";
export type { UnavailableReason } from "./conversations.js";
export type { VisitorTraits } from "./conversation-state.js";
export type { ResetOptions } from "./identity.js";
export type {
  PostHogOptions,
  InitOptions,
  CaptureResult,
  ConversationTheme,
  IdentityClaim,
  SessionRecordingOptions,
  LogRecord,
  SiteApp,
  SiteAppEvent,
  NetworkRequestRecord,
} from "./options.js";
export type { SentryEvent, SentryOptions } from "./sentry.js";
export { SentryIntegration } from "./sentry-integration.js";
export type { DisplayOptions } from "./survey-display.js";
export type { SurveyContext, SurveyListener } from "./survey-list.js";
export type { SurveyVisibility } from "./surveys.js";
export type { PageTool } from "./webmcp-tools.js";
export type { Properties, Value } from "./values.js";

export interface PostHogClientOptions extends InitOptions {
  /** Project token, for example "phc_...". */
  token: string;
  /**
   * Defaults to true. Pass false until the visitor agrees. A choice that is
   * already stored wins over this value.
   */
  consent?: boolean;
}

/** Start PostHog without adding anything to the page's globals. */
export const createPostHog = ({
  consent = true,
  token,
  ...options
}: PostHogClientOptions) => {
  if (!token?.trim()) {
    throw new TypeError("Expected a project token");
  }
  const client = new PostHog({ consent, route: "createPostHog()" });
  client.init(token, options);
  return client;
};

export type InstallOptions = Partial<PostHogClientOptions>;
type PostHogGlobal = PostHog & { __SV?: number };
interface Globals extends Window {
  posthog?: PostHogGlobal | Stub;
}
const registry = createRegistry<Globals, PostHog>();

const isStub = (value: Globals["posthog"]): value is Stub =>
  Array.isArray(value);

/**
 * Expose window.posthog and run what PostHog's snippet queued. Pass a token to
 * start the main client here when the page has no snippet.
 */
export const installPostHog = ({
  consent = true,
  token,
  ...options
}: InstallOptions = {}) => {
  const host: Globals = window;
  return installOnce(registry, host, () => {
    const previous = host.posthog;
    if (previous && !isStub(previous)) {
      throw new Error("PostHog is already installed");
    }
    const client = new PostHog({ consent, route: "installPostHog()" });
    const main: PostHogGlobal = Object.assign(client, {
      SentryIntegration,
      __SV: 1,
    });
    const dispose = client.dispose.bind(client);
    if (previous) {
      drainStub(client, previous);
    }
    if (token && !client.__loaded) {
      client.init(token, options);
    }
    const restore = exposeGlobal(host, "posthog", main);
    client.dispose = () => {
      dispose();
      restore();
    };
    return client;
  });
};
