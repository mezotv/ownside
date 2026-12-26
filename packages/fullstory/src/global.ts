import { isCallable } from "@ownside/core/callable";
import { exposeGlobal } from "@ownside/core/client";
import { cookieEntries } from "@ownside/core/cookies";
import { isFlag, isText } from "@ownside/core/values";

import { createClient } from "./client.js";
import type { FullStoryOptions } from "./client.js";
import { defaultNamespace } from "./environment.js";
import type { EnvironmentOptions } from "./environment.js";
import { signatureOf } from "./frame-host.js";
import { reasons } from "./kinds.js";
import { sessionName } from "./session-link.js";
import { createRun, createStub } from "./stub.js";
import type { FullStoryApi } from "./stub.js";

const textGlobals = [
  "_fs_app_host",
  "_fs_cookie_domain",
  "_fs_ext_host",
  "_fs_ext_org",
  "_fs_host",
  "_fs_namespace",
  "_fs_org",
  "_fs_rec_host",
  "_fs_rec_settings_host",
  "_fs_replay_flags",
  "_fs_tab_id",
] as const;
type TextGlobal = (typeof textGlobals)[number];
export interface Globals extends Partial<Record<TextGlobal, string>> {
  FS?: FullStoryApi;
  _fs_capture_on_start?: boolean;
  _fs_capture_on_startup?: boolean;
  _fs_disable_resume?: boolean;
  _fs_is_outer_script?: boolean;
  _fs_ready?: (failed?: boolean) => void;
  _fs_run_in_iframe?: boolean;
  _fs_shutdown?: (elementId?: string) => void;
  _fs_skip_iframe_injection?: boolean;
  _fs_use_socket?: boolean;
}
export type InstallOptions = Partial<FullStoryOptions>;

type Apis = Partial<Record<string, FullStoryApi>>;

const namespaceOf = (host: Globals) =>
  document.querySelector<HTMLElement>("script[data-fs-namespace]")?.dataset
    .fsNamespace ||
  host._fs_namespace ||
  defaultNamespace;

/** Read what the snippet left in the page. */
const readGlobals = (host: Globals): EnvironmentOptions => {
  const text = (name: TextGlobal) => {
    const value = host[name];
    return isText(value) && value ? value : undefined;
  };
  const capture = host._fs_capture_on_startup ?? host._fs_capture_on_start;
  const joins = host._fs_run_in_iframe ? "join" : undefined;
  return {
    captureOnStartup: isFlag(capture) ? capture : true,
    cookieDomain: text("_fs_cookie_domain"),
    disableResume: host._fs_disable_resume === true,
    frame: host._fs_is_outer_script ? "separate" : joins,
    host: text("_fs_ext_host") ?? text("_fs_host"),
    hosts: {
      app: text("_fs_app_host") ?? "",
      edge: text("_fs_rec_settings_host") ?? "",
      recorder: text("_fs_rec_host") ?? "",
    },
    organization: text("_fs_ext_org") ?? text("_fs_org") ?? "",
    replayFlags: text("_fs_replay_flags"),
    skipFrames: host._fs_skip_iframe_injection === true,
    tabId: text("_fs_tab_id"),
    useSocket: host._fs_use_socket === true,
  };
};

export const installGlobal = (
  host: Globals,
  { consent = true, ...options }: InstallOptions
) => {
  const namespace = options.namespace ?? namespaceOf(host);
  // SAFETY: The snippet puts its function under this name, which the next lines check.
  const apis = host as Apis;
  const existing = apis[namespace];
  if (existing && !isCallable(existing)) {
    throw new Error(`Another script uses window.${namespace}`);
  }
  if (existing?._fs_loaded) {
    throw new Error("Fullstory is already installed");
  }
  const api = existing ?? createStub();
  const restores = existing ? [] : [exposeGlobal(apis, namespace, api)];
  const client = createClient({
    ...readGlobals(host),
    snippetVersion: existing?._v ?? (existing ? "unknown" : api._v),
    ...options,
    namespace,
  });
  const run = createRun(client.run);
  const signature = () => {
    const session = client.current?.page?.session;
    return session ? signatureOf(session) : null;
  };
  const queued = api.q ?? [];
  const members: Partial<FullStoryApi> = {
    _api: run,
    _cookies: () => Object.fromEntries(cookieEntries()),
    _fs_loaded: true,
    _setCookie: (name, value) => client.current?.setCookie?.(name, value),
    _withEventQueue(expected, task) {
      const page = client.current?.page;
      if (page && expected === signature()) {
        task({ enqueue: (event) => page.record(event) });
      }
    },
    _withRecorder(expected, task) {
      const known = signature();
      if (known !== null && (expected === undefined || expected === known)) {
        task({ pageSignature: () => known });
      }
    },
    disableConsole: () => {
      run("setConfig", { console: false });
    },
    enableConsole: () => {
      run("setConfig", { console: true });
    },
    getCurrentSession: () => sessionName(client.current?.page?.session),
    getCurrentSessionURL: (now) =>
      client.current?.session(now ? "url.now" : "url") ?? null,
    getFullstoryId: (node) => client.current?.page?.nodeId(node) ?? 0,
    log: (...values) => {
      run("log", values);
    },
    restart: () => {
      run("restart");
    },
    shutdown: () => {
      run("shutdown");
    },
  };
  if (api.q) {
    delete api.q;
    // The function of the snippet adds later calls to its queue again.
    restores.push(() => {
      api.q = [];
    });
  }
  // SAFETY: The list has the names of these members.
  for (const name of Object.keys(members) as (keyof typeof members)[]) {
    restores.push(exposeGlobal(api, name, members[name]));
  }
  restores.push(
    exposeGlobal(host, "_fs_shutdown", (elementId) => {
      const page = client.current?.page;
      const element = elementId
        ? document.querySelector(`#${CSS.escape(elementId)}`)
        : null;
      page?.stop(reasons.api);
      if (element) {
        page?.embed?.(element);
      }
    })
  );
  for (const call of queued) {
    run(...call);
  }
  client.consent(consent);
  return {
    consent: client.consent,
    dispose() {
      client.dispose();
      for (const restore of restores.toReversed()) {
        restore();
      }
    },
    flush: client.flush,
  };
};
