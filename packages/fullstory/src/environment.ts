import { compact, isFlag, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { resolveHosts } from "./hosts.js";
import type { Hosts } from "./hosts.js";

/** What identifies an account and where its services are. */
export interface EnvironmentOptions {
  /** Defaults to true. With false the recording waits for the `start` command. */
  captureOnStartup?: boolean | undefined;
  /** The domain for cookies. By default the service names it. */
  cookieDomain?: string | undefined;
  /**
   * End the recording for good when the visitor was away for too long. By default a new one starts
   * when they return. The `restart` command still starts one.
   */
  disableResume?: boolean | undefined;
  /**
   * What to do when this page is itself in a frame. By default it joins the recording of the page
   * around it if all pages up to the top are readable, and is not recorded otherwise. `join` does
   * the first for the pages of another origin that `parentOrigins` names, and `separate` records it
   * like a page of its own.
   */
  frame?: "join" | "separate" | undefined;
  /**
   * Origins of frames in this page, such as `https://help.example.com`, whose recorders may join
   * this recording. They learn the settings and the IDs of the session. Frames of the same origin
   * need no entry.
   */
  frameOrigins?: readonly string[] | undefined;
  /** The base host of the services, such as `fullstory.com` or the host of a relay. */
  host?: string | undefined;
  /** Hosts of single services. They replace those that follow from `host`. */
  hosts?: Partial<Hosts> | undefined;
  /** The name of the global function. Defaults to `FS`. */
  namespace?: string | undefined;
  /** The organization ID, such as `o-1A2B3C-na1`. */
  organization: string;
  /**
   * Origins of pages around this one, such as `https://www.example.com`, that may receive its
   * recording with `frame: "join"`. A readable page of the same origin needs no entry.
   */
  parentOrigins?: readonly string[] | undefined;
  /**
   * Record what visitors enter into fields. By default only its length is recorded. Pass true for
   * all fields or a selector for some of them, which also applies to the fields inside its matches.
   * Passwords, payment cards, hidden fields and what the account protects are never revealed.
   */
  recordInputs?: boolean | string | undefined;
  /** Flags for the replay that Fullstory's support may ask for. */
  replayFlags?: string | undefined;
  /** An ID of another tool for this session. A new one starts a new session. */
  sessionUid?: string | undefined;
  /** Leave frames of the same origin out of the recording. */
  skipFrames?: boolean | undefined;
  /** The version of the snippet that the page uses. */
  snippetVersion?: string | undefined;
  tabId?: string | undefined;
  /** Upload over a WebSocket where the browser has it. */
  useSocket?: boolean | undefined;
}

export const defaultNamespace = "FS";

export interface Environment extends EnvironmentOptions {
  captureOnStartup: boolean;
  hosts: Hosts;
  namespace: string;
  snippetVersion: string;
  useSocket: boolean;
}

const hostsOf = (
  init: Fields,
  own: Partial<Hosts> | undefined,
  known: Hosts
): Hosts => ({
  app: textOf(init.appHost) || own?.app || known.app,
  edge: textOf(init.recSettingsHost) || own?.edge || known.edge,
  recorder: textOf(init.recHost) || own?.recorder || known.recorder,
});

/** Merge what the page passes to the `init` command into the options. */
export const createEnvironment = (
  options: EnvironmentOptions,
  init: Fields = {}
): Environment => {
  const host = textOf(init.host) ?? options.host;
  const organization = textOf(init.orgId) ?? options.organization;
  return {
    ...options,
    captureOnStartup: isFlag(init.captureOnStartup)
      ? init.captureOnStartup
      : (options.captureOnStartup ?? true),
    cookieDomain: textOf(init.cookieDomain) ?? options.cookieDomain,
    host,
    hosts: hostsOf(init, options.hosts, resolveHosts(organization, host)),
    namespace: options.namespace ?? defaultNamespace,
    organization,
    replayFlags: textOf(init.replayFlags) ?? options.replayFlags,
    sessionUid: textOf(init.sessionUid) ?? options.sessionUid,
    skipFrames: isFlag(init.skipIframeInjection)
      ? init.skipIframeInjection
      : (options.skipFrames ?? false),
    snippetVersion: options.snippetVersion ?? "2.1.0",
    tabId: textOf(init.tabId) ?? options.tabId,
    useSocket: isFlag(init.useSocket)
      ? init.useSocket
      : (options.useSocket ?? false),
  };
};

/** The environment under the names that `getConfig` documents. */
export const describeEnvironment = ({
  captureOnStartup,
  cookieDomain,
  frame,
  hosts,
  namespace,
  organization,
  replayFlags,
  sessionUid,
  skipFrames,
  snippetVersion,
  tabId,
  useSocket,
}: Environment): Fields =>
  // oxlint-disable-next-line sort-keys -- Keep the order of the original.
  compact({
    appHost: hosts.app,
    namespace,
    orgId: organization,
    recHost: hosts.recorder,
    recSettingsHost: hosts.edge,
    scheme: "https:",
    snippetVersion,
    captureOnStartup,
    cookieDomain,
    forceLocalResources: false,
    isOuterScript: frame === "separate",
    replayFlags,
    runInIframe: frame === "join",
    script: `${hosts.edge}/s/fs.js`,
    sessionUid,
    skipIframeInjection: skipFrames,
    tabId,
    useMockProtocol: false,
    useSocket,
  });
