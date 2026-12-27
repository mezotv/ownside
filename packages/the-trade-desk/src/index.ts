import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { whenParsed } from "@ownside/core/page";

import { accountId, defaultConfig } from "./configs.js";
import { dumpConfigs, dumpDynamicParams } from "./diagnostics.js";
import { runLegacy } from "./legacy.js";
import type { LegacyArguments } from "./legacy.js";
import { dynamicParameter } from "./parameters.js";
import { eventOf, methodOf, PixelSession } from "./session.js";
import type {
  DynamicParameter,
  EventMethod,
  PixelConfig,
  TradeDeskCommand,
  TradeDeskEvent,
  TradeDeskInit,
} from "./types.js";
import { forgetIdentities } from "./uid-session.js";

export type {
  DataProcessingOption,
  DynamicParameter,
  TradeDeskCommand,
  TradeDeskEvent,
  TradeDeskInit,
  UidConfig,
} from "./types.js";

export interface TradeDeskOptions {
  /** False sends, stores and deletes nothing until `consent` is called. */
  consent?: boolean;
  /** Parameters to fill from the page, per pixel ID. They add to those saved at The Trade Desk. */
  dynamicParams?: Record<string, DynamicParameter[]>;
}
export interface TradeDeskClientOptions
  extends TradeDeskOptions, TradeDeskInit {}

const manager = (options: TradeDeskOptions, exposeUid: boolean) => {
  // Accounts survive a denial, so that a new grant can start them again.
  const accounts: TradeDeskInit[] = [];
  let active: { session: PixelSession; signal: AbortSignal } | undefined;
  const start = (session: PixelSession, account: TradeDeskInit) => {
    const config = session.init(account);
    for (const pixel of config?.pixelIds ?? []) {
      const params = options.dynamicParams?.[pixel];
      if (params) {
        config?.dynamicParams.set(pixel, params.map(dynamicParameter));
      }
    }
  };
  const gate = consentGate((signal) => {
    const session = new PixelSession(signal, exposeUid);
    active = { session, signal };
    for (const account of accounts) {
      start(session, account);
    }
  });
  return {
    clear() {
      accounts.length = 0;
      active?.session.clear();
    },
    configs: () => active?.session.configs.all ?? [],
    /** Start or stop the pixel. A denial also deletes the UID identity. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        active?.session.uid.forget();
        active = undefined;
        forgetIdentities();
      }
    },
    current: () => active,
    /** Stop all work and remove the frames. A stored UID identity stays for the next visit. */
    dispose() {
      gate.dispose();
      active = undefined;
    },
    /** Wait for the events that have been sent. */
    async flush() {
      await active?.session.flush();
    },
    init(account: TradeDeskInit) {
      accounts.push(account);
      if (active) {
        start(active.session, account);
      }
    },
    run(method: EventMethod, params: TradeDeskEvent, sent?: () => void) {
      if (active) {
        active.session.run(method, params, sent);
      } else {
        sent?.();
      }
    },
  };
};

/** Create a Universal Pixel client without adding anything to `window`. */
export const createTheTradeDesk = ({
  consent: granted = true,
  dynamicParams = {},
  ...account
}: TradeDeskClientOptions) => {
  if (
    accountId(account.advertiserId) === undefined &&
    accountId(account.merchantId) === undefined
  ) {
    throw new TypeError("Expected an advertiserId or a merchantId");
  }
  const { consent, dispose, flush, init, run } = manager(
    { dynamicParams },
    false
  );
  init(account);
  if (granted) {
    consent(true);
  }
  return {
    consent,
    dispose,
    flush,
    /** Add another account or pixel. */
    init,
    /** Tell The Trade Desk that the visitor opted out. */
    optout: (params: TradeDeskEvent = {}) => run("optout", params),
    /** Send an event to the account and pixels that it names, or to the only one. */
    track: (params: TradeDeskEvent = {}) => run("event", params),
  };
};

type Queue = TradeDeskCommand[];
export interface TradeDeskFunction {
  (...command: TradeDeskCommand): void;
  dumpConfigs?: () => ReturnType<typeof dumpConfigs>;
  dumpDynamicParams?: () => ReturnType<typeof dumpDynamicParams>;
}
type LegacyApi = new (topUrl?: string) => {
  init: (...args: LegacyArguments) => void;
};
interface Host extends Window {
  TTDConversionEvents?: {
    argsToSdkFunction: (command: TradeDeskCommand) => void;
    clearAllConfigs: () => void;
    dumpConfigs: () => ReturnType<typeof dumpConfigs>;
    dumpDynamicParams: () => ReturnType<typeof dumpDynamicParams>;
    event: (
      params: TradeDeskEvent,
      config?: Partial<PixelConfig>,
      withSignals?: boolean
    ) => void;
  };
  TTDUniversalPixelApi?: LegacyApi;
  ttd_dom_ready?: (task: () => void) => void;
  ttd_up_api?: {
    init: (...args: LegacyArguments) => void;
    set_top_level_url: (url: string) => void;
    topLevelUrl: string;
  };
  ttdConversionEvents?: TradeDeskFunction;
  ttdConversionEventsLayer?: Queue;
}
export interface TradeDeskInstallation {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  readonly ttdConversionEvents: TradeDeskFunction;
}
const installations = createRegistry<Host, TradeDeskInstallation>();

/** Take over the `ttdConversionEvents` queue and run its commands. */
export const installTheTradeDesk = (options: TradeDeskOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): TradeDeskInstallation => {
    if (host.TTDConversionEvents) {
      throw new Error("The Universal Pixel is already installed");
    }
    const pixel = manager(options, true);
    const life = new AbortController();
    const queue: Queue = host.ttdConversionEventsLayer ?? [];
    const run = (command: TradeDeskCommand) => {
      const [name, params] = command;
      if (name === "init") {
        pixel.init(params);
        return;
      }
      const method = methodOf(name);
      if (method) {
        pixel.run(method, eventOf(params), () => {
          const index = queue.indexOf(command);
          if (index !== -1) {
            queue.splice(index, 1);
          }
        });
      }
    };
    const events: TradeDeskFunction =
      host.ttdConversionEvents ??
      ((...command) => {
        queue.push(command);
      });
    const inspectConfigs = () => dumpConfigs(pixel.configs());
    const inspectParams = () => dumpDynamicParams(pixel.configs());
    const legacy = (args: LegacyArguments, topUrl?: string) =>
      runLegacy(
        args,
        topUrl,
        (command) => {
          queue.push(command);
        },
        pixel.current
      );
    const UniversalPixel: LegacyApi = class {
      private readonly topUrl: string | undefined;
      constructor(topUrl?: string) {
        this.topUrl = topUrl;
      }
      init(...args: LegacyArguments) {
        legacy(args, this.topUrl);
      }
    };
    const restore = [
      exposeGlobal(host, "ttdConversionEventsLayer", queue),
      exposeGlobal(host, "ttdConversionEvents", events),
      exposeGlobal(host, "TTDUniversalPixelApi", UniversalPixel),
      exposeGlobal(host, "ttd_dom_ready", (task) => {
        whenParsed(life.signal, () => later(life.signal, 0, task));
      }),
      exposeGlobal(host, "ttd_up_api", {
        init(...args) {
          legacy(args, this.topLevelUrl);
        },
        set_top_level_url(url) {
          this.topLevelUrl = url;
        },
        topLevelUrl: "",
      }),
      exposeGlobal(host, "TTDConversionEvents", {
        argsToSdkFunction: run,
        clearAllConfigs: pixel.clear,
        dumpConfigs: inspectConfigs,
        dumpDynamicParams: inspectParams,
        event(params, config = {}, withSignals = false) {
          pixel
            .current()
            ?.session.send(
              params,
              { ...defaultConfig(), ...config },
              withSignals
            );
        },
      }),
    ];
    events.dumpConfigs = inspectConfigs;
    events.dumpDynamicParams = inspectParams;
    queue.push = (...commands) => {
      const length = Array.prototype.push.apply(queue, commands);
      for (const command of commands) {
        run(command);
      }
      return length;
    };
    if (options.consent !== false) {
      pixel.consent(true);
    }
    const waiting = [...queue];
    for (const command of waiting) {
      run(command);
    }
    return {
      consent: pixel.consent,
      dispose() {
        life.abort();
        pixel.dispose();
        Reflect.deleteProperty(queue, "push");
        Reflect.deleteProperty(events, "dumpConfigs");
        Reflect.deleteProperty(events, "dumpDynamicParams");
        for (const undo of restore) {
          undo();
        }
      },
      flush: pixel.flush,
      ttdConversionEvents: events,
    };
  });
};
