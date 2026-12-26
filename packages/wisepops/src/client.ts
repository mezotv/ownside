import type { Fields, Value } from "@ownside/core/values";

import type { CallbackListener } from "./callbacks.js";
import type { PropertyMode, WisepopsOptions } from "./commands.js";
import { createEngine, obstacle } from "./engine.js";
import type { Engine, EngineOptions } from "./engine.js";
import { forgetVisitor } from "./forget.js";
import { createSiteLoader } from "./published.js";
import type { CampaignId } from "./session.js";

export interface WisepopsClientOptions extends EngineOptions {
  /**
   * With `false`, nothing starts, is stored or is sent before `consent(true)`. What
   * an earlier visit stored stays until `consent(false)` is called.
   */
  consent?: boolean;
}
type Task = (engine: Engine) => void;
const maxWaiting = 100;

/** Run Wisepops without any global. */
export const createWisepops = (options: WisepopsClientOptions) => {
  let engine: Engine | undefined;
  let disposed = false;
  let waiting: Task[] = [];
  let arrival = 0;
  const site = createSiteLoader(options, (complete) => {
    const global = {};
    const created = createEngine(complete, { arrival, global });
    engine = created;
    Object.assign(global, created.members);
    created.start({
      whenReady: () => {
        // There is no global that the page could be waiting for.
      },
      whenStarted() {
        for (const task of waiting.splice(0)) {
          task(created);
        }
      },
    });
  });
  const start = () => {
    if (engine || disposed || site.loading) {
      return;
    }
    if (obstacle(options)) {
      waiting = [];
      return;
    }
    arrival = Date.now();
    site.start();
  };
  const stop = () => {
    site.stop();
    engine?.dispose();
    engine = undefined;
    waiting = [];
  };
  const run = (task: Task) => {
    if (engine) {
      task(engine);
    } else if (!disposed && waiting.length < maxWaiting) {
      waiting.push(task);
    }
  };
  const client = {
    /** Start, or stop everything and remove what was stored. */
    consent(granted: boolean) {
      if (granted) {
        start();
        return;
      }
      stop();
      forgetVisitor(options.siteId);
    },
    dispose() {
      disposed = true;
      stop();
    },
    /** Look for campaigns that wait for this event. */
    event: (name: string) =>
      run(({ commands }) => commands.actions.event(name)),
    async flush() {
      await site.settled();
      await engine?.flush();
    },
    /** Report a conversion, with the revenue or the options of a goal. */
    goal: (name?: string | null, amount?: Value) =>
      run(({ commands }) => commands.actions.goal(name, amount)),
    listen: (
      name: string,
      idOrListener: CallbackListener | CampaignId,
      listener?: CallbackListener
    ) =>
      run(({ commands }) =>
        commands.actions.listen(name, idOrListener, listener)
      ),
    options: (values: WisepopsOptions) =>
      run(({ commands }) => commands.actions.options({ ...values })),
    pageview: () => run(({ commands }) => commands.actions.pageview()),
    /** Keep the state after the browser session, with `defaultConsent: "denied"`. */
    persist: () => run(({ commands }) => commands.actions.consent("granted")),
    properties: (values: Fields, mode?: PropertyMode) =>
      run(({ commands }) => commands.actions.properties(values, mode)),
  };
  if (options.consent !== false) {
    start();
  }
  return client;
};
export type WisepopsClient = ReturnType<typeof createWisepops>;
