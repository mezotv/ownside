import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import type {
  CommandArguments,
  CommandName,
  Commands,
  RunCommand,
} from "./api.js";
import { createClient } from "./client.js";
import type { Client, ClientOptions } from "./client.js";
import type { AdobeTargetConfig } from "./config.js";
import type { Option, Options } from "./options.js";

export type * from "./api.js";
export { createAtjs, installAtjs } from "./atjs/client.js";
export type { AtjsClient, AtjsControls, AtjsOptions } from "./atjs/client.js";
export type { TargetEventDetail } from "./atjs/events.js";
export { createTargetExtension } from "./atjs/extension.js";
export type { TagsContext, TargetExtension } from "./atjs/extension.js";
export type { RenderResult } from "./atjs/render.js";
export type {
  AtjsHooks,
  DataProvider,
  DeliveryRequest,
  DeliveryResponse,
  LegacyOffer,
  TargetApi,
  TargetGlobalSettings,
  TargetScript,
  TargetSettings,
} from "./atjs/types.js";
export type { ClientOptions } from "./client.js";
export type { ConsentObject, SetConsentOptions } from "./consent-command.js";
export type {
  AdobeTargetConfig,
  ClickCollection,
  InteractionMode,
  LinkClick,
  LinkDetails,
} from "./config.js";
export type {
  ApplyResponseOptions,
  SendEventOptions,
} from "./data-collector.js";
export type { BeforeSend, EventContent } from "./event.js";
export type { PersonalizationOptions, PlayerDetails } from "./extension.js";
export type { AppendIdentityOptions, GetIdentityOptions } from "./identity.js";
export type { Monitor, MonitorData } from "./logger.js";
export type {
  MediaEventOptions,
  MediaSessionOptions,
  MediaXdm,
} from "./media.js";
export type { MediaTracker } from "./media-tracker.js";
export type { ApplyPropositionsOptions } from "./personalization.js";
export type { ConfigOverrides } from "./requests.js";
export type {
  CollectItemEvent,
  EvaluateRulesetsOptions,
  SubscribeRulesetItemsOptions,
} from "./rules-engine.js";
export type { IdentityPartners, OfferScript } from "./runtime.js";

type QueueEntry = [
  resolve: (value: Options) => void,
  reject: (reason: Error) => void,
  command: [name: string, options?: Option],
];
type AlloyStub = ((name: string, options?: Option) => Promise<Options>) & {
  q?: QueueEntry[];
};

export type AdobeTargetClient = {
  [Name in Exclude<CommandName, "configure">]: (
    ...options: CommandArguments<Name>
  ) => Promise<Commands[Name][1]>;
} & {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
};
export interface AdobeTargetOptions extends AdobeTargetConfig, ClientOptions {}

const execute = async <Name extends CommandName>(
  client: Client,
  instance: string,
  command: Name,
  options: Commands[Name][0]
) => {
  // SAFETY: The rule of the command checks its options.
  const given = options as Option;
  const result: Options = await client.execute(instance, command, given);
  // SAFETY: The table of commands describes what each one answers.
  return result as Commands[Name][1];
};

/** Use Adobe's Web SDK without a global. */
export const createAdobeTarget = ({
  consent,
  identityPartners,
  onOfferScript,
  ...config
}: AdobeTargetOptions): AdobeTargetClient => {
  const name = "alloy";
  const client = createClient(
    { consent: consent ?? true, identityPartners, onOfferScript },
    [name],
    () => {
      // The configuration is restored on every start.
    }
  );
  // SAFETY: The rules for the configuration check every member.
  const settings = config as Options;
  client.setup(name, settings);
  client.start();
  const run =
    <Name extends CommandName>(command: Name) =>
    (...[options]: CommandArguments<Name>) =>
      execute(client, name, command, options);
  return {
    appendIdentityToUrl: run("appendIdentityToUrl"),
    applyPropositions: run("applyPropositions"),
    applyResponse: run("applyResponse"),
    consent: client.consent,
    createEventMergeId: run("createEventMergeId"),
    createMediaSession: run("createMediaSession"),
    dispose: client.dispose,
    evaluateRulesets: run("evaluateRulesets"),
    flush: client.flush,
    getIdentity: run("getIdentity"),
    getLibraryInfo: run("getLibraryInfo"),
    getMediaAnalyticsTracker: run("getMediaAnalyticsTracker"),
    sendEvent: run("sendEvent"),
    sendMediaEvent: run("sendMediaEvent"),
    sendPushSubscription: run("sendPushSubscription"),
    setConsent: run("setConsent"),
    setDebug: run("setDebug"),
    subscribeRulesetItems: run("subscribeRulesetItems"),
  };
};

export interface InstallOptions extends ClientOptions {
  /** Configure the first instance, if the page's snippet does not. */
  config?: AdobeTargetConfig;
}
export interface InstalledAdobeTarget {
  /** Run a command on the first instance. */
  command: RunCommand;
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
}
interface AlloyWindow extends Window {
  __alloyNS?: string[];
}
/** The page chooses the names of its instances. */
type NamedHost = AlloyWindow & Record<string, AlloyStub | undefined>;

const createStub = () => {
  const queue: QueueEntry[] = [];
  const stub: AlloyStub = async (...command) => {
    const { promise, reject, resolve } = Promise.withResolvers<Options>();
    queue.push([resolve, reject, command]);
    return await promise;
  };
  stub.q = queue;
  return stub;
};

const install = (
  { config, ...options }: InstallOptions,
  host: AlloyWindow
): InstalledAdobeTarget => {
  // SAFETY: Each listed name holds the stub that the page's snippet created.
  const named = host as NamedHost;
  const undo: (() => void)[] = [];
  if (!host.__alloyNS?.length) {
    undo.push(exposeGlobal(host, "__alloyNS", ["alloy"]));
  }
  const names = [...new Set(host.__alloyNS)];
  const [first = "alloy"] = names;
  const starts = new Map<string, (signal: AbortSignal) => void>();
  const client = createClient(options, names, (name, signal) =>
    starts.get(name)?.(signal)
  );
  // SAFETY: The rules for the configuration check every member.
  const settings = config as Options | undefined;
  client.setup(first, settings);
  for (const name of names) {
    if (!named[name]) {
      undo.push(exposeGlobal(named, name, createStub()));
    }
    const stub = named[name];
    if (stub) {
      stub.q ??= [];
      const queue = stub.q;
      const receive = ([resolve, reject, [command, given]]: QueueEntry) => {
        void (async () => {
          try {
            resolve(await client.execute(name, command, given));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        })();
      };
      starts.set(name, (signal) => {
        queue.push = (...entries) => {
          for (const entry of entries) {
            receive(entry);
          }
          return queue.length;
        };
        // Without consent, the queue collects commands for the next grant again.
        signal.addEventListener("abort", () =>
          Reflect.deleteProperty(queue, "push")
        );
        for (const entry of queue.splice(0)) {
          receive(entry);
        }
      });
    }
  }
  client.start();
  return {
    command: (name, ...[given]) => execute(client, first, name, given),
    consent: client.consent,
    dispose() {
      client.dispose();
      for (const restore of undo.toReversed()) {
        restore();
      }
    },
    flush: client.flush,
  };
};

const registry = installations<Window, InstalledAdobeTarget>();
/** Answer the commands of the standard `alloy` snippet. */
export const installAdobeTarget = (
  options: InstallOptions = {},
  host: Window = window
) => installOnce(registry, host, () => install(options, host));
