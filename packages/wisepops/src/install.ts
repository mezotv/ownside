import { isCallable } from "@ownside/core/callable";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { activityTypes } from "./activity.js";
import type { ActivityType } from "./activity.js";
import type { CommandArgument } from "./commands.js";
import { createEngine, obstacle } from "./engine.js";
import type { Engine, EngineOptions } from "./engine.js";
import { hasBell } from "./feed-bell.js";
import { forgetVisitor } from "./forget.js";
import { createSiteLoader } from "./published.js";
import type { CampaignId, CampaignType } from "./session.js";

/** The arguments of one call. Snippets push the `arguments` object. */
type Call = ArrayLike<CommandArgument> & Iterable<CommandArgument>;
/** The function that the snippet of Wisepops puts on the page. */
export interface WisepopsGlobal {
  (...args: CommandArgument[]): void;
  _nonce?: string;
  /** When the snippet ran. */
  l?: number | string;
  q?: Call[];
}
interface Internals {
  EventType: Record<string, string>;
  getPageViewCount: () => number;
  getVisitor: Engine["state"]["visitor"]["ready"];
  handleExternalSubscription: () => void;
  hidePushPrompt: (days: number | null) => void;
  shouldPushPromptBeVisible: () => boolean;
  track: (type: ActivityType, payload?: Fields) => void;
  triggerPushSubscription: () => Promise<boolean>;
  version: 1;
}
type LoaderCallback = (global: WisepopsGlobal) => void;
interface Host extends Window {
  WisePopsLoaderCallback?: LoaderCallback | undefined;
  WisePopsObject?: string;
  WisepopsAddToCookiePage?: () => void;
  __WISEPOPS_ALLOW_DEBUG__?: boolean;
  __WISEPOPS_PREVIEW_MODE__?: Value;
  __wisepops__?: Internals;
  wiseStorage?: object;
  wisepops_key?: string;
  wisepops_started?: boolean;
}
interface GlobalMembers extends Partial<Engine["members"]> {
  _getDebugData?: Engine["debug"];
  isPreviewMode?: Value;
}
type Provided = GlobalMembers | Partial<Host>;
export interface InstallOptions extends EngineOptions {
  /**
   * With `false`, nothing starts before `consent(true)` on the handle. What an
   * earlier visit stored stays until `consent(false)` is called.
   */
  consent?: boolean;
}

const internalsOf = ({ activity, push, state }: Engine): Internals => ({
  EventType: Object.fromEntries(activityTypes.map((type) => [type, type])),
  getPageViewCount: () => state.session.data().pageviews,
  getVisitor: state.visitor.ready,
  handleExternalSubscription: () => state.history.setSubscribed(),
  hidePushPrompt: push.hidePrompt,
  shouldPushPromptBeVisible: push.shouldPrompt,
  track: activity.track,
  triggerPushSubscription: push.request,
  version: 1,
});
const storageOf = ({ state }: Engine, global: WisepopsGlobal) => ({
  _getObj: () => global,
  isConverted: state.history.isConverted,
  setConverted: state.history.setConverted,
  setDisplayed(id: CampaignId, type: CampaignType) {
    state.history.setDisplayed(id);
    state.session.setDisplayed(id, type);
  },
});
const timeOf = (value: number | string | undefined) => {
  const time = isText(value) ? Number(value) : value;
  return isNumber(time) && time ? time : undefined;
};
const globalOf = (host: Host, key: string) =>
  // SAFETY: The snippet of Wisepops names its own function here. It is checked by the caller.
  (host as Host & Record<string, WisepopsGlobal | undefined>)[key];

const createStub = (queue: Call[]): WisepopsGlobal =>
  Object.assign(
    (...args: CommandArgument[]) => {
      queue.push(args);
    },
    { l: Date.now() }
  );

/** Put Wisepops behind the global of its own snippet. */
const connect = (host: Host, options: InstallOptions) => {
  const known = host.wisepops_key ?? host.WisePopsObject;
  const key = known || "wisepops";
  const previous = globalOf(host, key);
  const queue: Call[] = previous?.q ?? [];
  const isOwn = !isCallable(previous);
  const global = isCallable(previous) ? previous : createStub(queue);
  let engine: Engine | undefined;
  const site = createSiteLoader(options, (complete) => {
    if (host.wisepops_started) {
      console.warn("[wisepops] The original loader started first.");
      return;
    }
    const nonce = options.nonce ?? global._nonce;
    const created = createEngine(
      { ...complete, ...(nonce && { nonce }) },
      { arrival: timeOf(global.l), global }
    );
    engine = created;
    const { scope } = created;
    const provide = <Target extends Host | WisepopsGlobal>(
      target: Target,
      members: Provided
    ) => {
      Object.assign(target, members);
      for (const name of Object.keys(members)) {
        scope.add(() => Reflect.deleteProperty(target, name));
      }
    };
    global.q = queue;
    provide(global, {
      ...created.members,
      ...(host.__WISEPOPS_ALLOW_DEBUG__ && {
        _getDebugData: created.debug,
      }),
      isPreviewMode: host.__WISEPOPS_PREVIEW_MODE__,
    });
    const run = (call: Call) => created.commands.call([...call]);
    const showInternals = () => {
      if (!host.__wisepops__) {
        provide(host, { __wisepops__: internalsOf(created) });
      }
    };
    created.start({
      whenReady() {
        provide(host, {
          WisePopsObject: key,
          WisepopsAddToCookiePage: () => {
            // The original keeps this name for old pages. It does nothing.
          },
          wiseStorage: storageOf(created, global),
          wisepops_key: key,
          wisepops_started: true,
        });
        const callback = host.WisePopsLoaderCallback;
        const notify = (listener: LoaderCallback | undefined) => {
          if (isCallable(listener)) {
            try {
              listener(global);
            } catch (error) {
              console.error(`WisePops - LoaderCallback - ${String(error)}`);
            }
          }
        };
        notify(callback);
        Object.defineProperty(host, "WisePopsLoaderCallback", {
          configurable: true,
          // oxlint-disable-next-line eslint/accessor-pairs -- Pages see only a setter in the original.
          set: notify,
        });
        scope.add(() => {
          Reflect.deleteProperty(host, "WisePopsLoaderCallback");
          if (callback) {
            host.WisePopsLoaderCallback = callback;
          }
        });
        if (hasBell(complete.settings?.notifications)) {
          showInternals();
        }
      },
      whenStarted() {
        for (const call of queue.splice(0)) {
          run(call);
        }
        // Later calls run at once. The queue itself stays empty.
        Object.defineProperty(queue, "push", {
          configurable: true,
          value: (...calls: Call[]) => {
            for (const call of calls) {
              run(call);
            }
            return 0;
          },
          writable: true,
        });
        scope.add(() => Reflect.deleteProperty(queue, "push"));
      },
    });
  });
  const start = () => {
    if (!engine && !site.loading && !obstacle(options)) {
      site.start();
    }
  };
  const stop = () => {
    site.stop();
    engine?.dispose();
    engine = undefined;
  };
  if (isOwn) {
    Reflect.set(host, key, global);
  }
  return {
    /** Start, or stop everything and remove what was stored. */
    consent(granted: boolean) {
      if (granted) {
        start();
      } else {
        stop();
        queue.length = 0;
        forgetVisitor(options.siteId);
      }
    },
    dispose() {
      stop();
      if (isOwn && globalOf(host, key) === global) {
        Reflect.deleteProperty(host, key);
      }
    },
    async flush() {
      await site.settled();
      await engine?.flush();
    },
    global,
    start,
  };
};
export type WisepopsHandle = Omit<ReturnType<typeof connect>, "start">;

const registry = createRegistry<Host, WisepopsHandle>();
/** Take over the snippet of Wisepops. A second call returns the same handle. */
export const installWisepops = (options: InstallOptions): WisepopsHandle => {
  const host: Host = window;
  const current = registry.get(host);
  if (current) {
    return current;
  }
  if (host.wisepops_started) {
    throw new Error("Wisepops is already running on this page");
  }
  const { start, ...connection } = connect(host, options);
  const handle: WisepopsHandle = {
    ...connection,
    dispose() {
      connection.dispose();
      registry.release(host, handle);
    },
  };
  registry.set(host, handle);
  if (options.consent !== false) {
    start();
  }
  return handle;
};
