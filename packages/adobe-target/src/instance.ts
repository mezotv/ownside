import { pendingWork } from "@ownside/core/client";

import { advertisingExtension } from "./advertising.js";
import { audiencesExtension } from "./audiences.js";
import { clicksExtension } from "./clicks.js";
import { readConfig } from "./config.js";
import type { Config, createUniqueness, LinkDetails } from "./config.js";
import { consentExtension } from "./consent-command.js";
import { createConsentState } from "./consent.js";
import { contextExtension, libraryVersion } from "./context.js";
import {
  dataCollectorExtension,
  eventMergeExtension,
} from "./data-collector.js";
import { toError } from "./data.js";
import { createEdge } from "./edge.js";
import { createEvents, isDeclined } from "./events.js";
import type { Command, Decision, Extension } from "./extension.js";
import { blame, createHooks } from "./hooks.js";
import type { HookRunner } from "./hooks.js";
import { identityExtension } from "./identity.js";
import type { FireImage } from "./images.js";
import { createDebugSwitch, createLogger } from "./logger.js";
import {
  mediaTrackerExtension,
  streamingMediaExtension,
} from "./media-commands.js";
import { isHandler, isMissing, isOptions } from "./options.js";
import type { Option, Options } from "./options.js";
import { personalizationExtension } from "./personalization.js";
import { pushExtension } from "./push.js";
import { rulesExtension } from "./rules-engine.js";
import type { PageHooks, Runtime } from "./runtime.js";
import { exactRecord, flag, required } from "./schema.js";
import { pageStore } from "./storage.js";
import type { Store } from "./storage.js";

/** What the instances on one page have in common. */
export interface Shared {
  apexDomain: string;
  clickMemory: Store;
  fireImage: FireImage;
  hooks: PageHooks;
  signal: AbortSignal;
  uniqueness: ReturnType<typeof createUniqueness>;
}
interface Ready {
  commands: Map<string, Command & { owner: string }>;
  inspect: (element: Element) => LinkDetails;
  pending: () => boolean;
}
interface ClickedEvent extends MouseEvent {
  /** Adobe Analytics marks clicks that it created itself. */
  s_fe?: number;
}

const configureName = "configure";
const debugName = "setDebug";
const commandHelp = "https://adobe.ly/3sHgQHb";

const libraryExtension = (
  config: Options,
  features: () => readonly Extension[]
): Extension => ({
  commands: {
    getLibraryInfo: {
      run() {
        const all = features();
        const names = all.flatMap(({ commands = {} }) => Object.keys(commands));
        const configs = Object.fromEntries(
          Object.entries(config).map(([key, value]) => [
            key,
            isHandler(value) ? value.toString() : value,
          ])
        );
        return {
          libraryInfo: {
            commands: [...names, configureName, debugName].toSorted(),
            components: all.map(({ name }) => name),
            configs,
            version: libraryVersion,
          },
        };
      },
    },
  },
  name: "LibraryInfo",
});

/** Send clicks that a feature has something to say about. */
const watchClicks = (runtime: Runtime, hooks: HookRunner) => {
  const collect = async (clicked: ClickedEvent) => {
    const [element = clicked.target] = clicked.composedPath();
    if (!(element instanceof Element)) {
      return;
    }
    const event = runtime.createEvent();
    event.unloading = true;
    await hooks.run("click", (feature) => feature.click?.({ element, event }));
    if (!event.isEmpty()) {
      await runtime.sendEvent(event);
    }
  };
  document.addEventListener(
    "click",
    (clicked: ClickedEvent) => {
      if (!clicked.s_fe) {
        runtime.background("click collection", () => collect(clicked));
      }
    },
    { capture: true, signal: runtime.signal }
  );
};

const checked = (
  name: string,
  { documentation = commandHelp, rule }: Command,
  options: Option,
  warn: (message: string) => void
): Options => {
  try {
    const result = rule ? rule(options, "", warn) : options;
    return isOptions(result) ? result : {};
  } catch (error) {
    throw new Error(
      `Invalid ${name} command options:\n\t - ${String(error)} For command documentation see: ${documentation}`,
      { cause: error }
    );
  }
};

const prefixed = (error: Error, instanceName: string) => {
  try {
    error.message = `[${instanceName}] ${error.message}`;
  } catch {
    // Some browser errors have a message that cannot change.
  }
  return error;
};

/** One named client. It accepts commands and answers each with a promise. */
export const createInstance = (instanceName: string, shared: Shared) => {
  const { signal, uniqueness } = shared;
  const debug = createDebugSwitch(instanceName, signal);
  const logger = createLogger(debug, instanceName);
  const work = pendingWork();
  const choices = pendingWork();
  const stopped = Promise.withResolvers<Options>();
  signal.addEventListener("abort", () => stopped.resolve({}), { once: true });
  let configured: Promise<Ready> | undefined;
  let ready: Ready | undefined;
  let broken = false;

  const background: Runtime["background"] = (
    operation,
    task,
    { endless = false } = {}
  ) => {
    const run = async () => {
      try {
        await task();
      } catch (error) {
        const problem = toError(error instanceof Error ? error : String(error));
        if (signal.aborted) {
          return;
        }
        if (isDeclined(problem)) {
          logger.warn(
            `The ${operation} could not fully complete. ${problem.message}`
          );
        } else {
          logger.error(`The ${operation} failed.`, problem);
        }
      }
    };
    if (endless) {
      void run();
    } else {
      void work.track(run());
    }
  };

  const assemble = async (
    config: Config & Options,
    finish: (parts: Ready) => void
  ) => {
    const features: Extension[] = [];
    const hooks = createHooks(features, signal);
    const consent = createConsentState(logger);
    const { apexDomain, fireImage } = shared;
    const edge = createEdge(
      config,
      logger,
      signal,
      {
        async failure() {
          await hooks.run("failure", (feature) => feature.failure?.());
        },
        async request(draft) {
          await hooks.run("request", (feature) => feature.request?.(draft));
        },
        response: (response) =>
          hooks.run("response", (feature) => feature.response?.(response)),
      },
      apexDomain
    );
    const basis = {
      apexDomain,
      background,
      config,
      consent,
      edge,
      logger,
      page: shared.hooks,
      signal,
    };
    const runtime: Runtime = {
      ...basis,
      ...createEvents(basis, hooks),
      decide: (decision: Decision) =>
        background("decision", async () => {
          await hooks.run("decision", (feature) =>
            feature.decision?.(decision)
          );
        }),
    };
    const own = (name: string): Runtime => ({
      ...runtime,
      logger: createLogger(debug, instanceName, name),
    });
    const { sessionStorageEnabled } = config.clickCollection;
    const clicks = clicksExtension(
      own("ActivityCollector"),
      sessionStorageEnabled
        ? pageStore("sessionStorage", config.orgId, signal)
        : shared.clickMemory
    );
    const identity = identityExtension(own("Identity"), fireImage);
    features.push(
      clicks,
      advertisingExtension(own("Advertising")),
      audiencesExtension(own("Audiences"), fireImage),
      consentExtension(own("Consent")),
      eventMergeExtension,
      mediaTrackerExtension(own("Legacy Media Analytics")),
      personalizationExtension(own("Personalization")),
      pushExtension(own("Push Notifications"), identity.visitor),
      rulesExtension(own("RulesEngine")),
      streamingMediaExtension(own("Streaming media")),
      contextExtension(own("Context")),
      dataCollectorExtension(own("DataCollector")),
      identity,
      libraryExtension(config, () => features)
    );
    const parts: Ready = {
      commands: new Map(
        features.flatMap(({ commands = {}, name: owner }) =>
          Object.entries(commands).map(
            ([name, command]) => [name, { ...command, owner }] as const
          )
        )
      ),
      inspect: clicks.inspect,
      pending: () => consent.pending,
    };
    finish(parts);
    watchClicks(own("ActivityCollector"), hooks);
    await hooks.run("start", (feature) => feature.start?.());
    return parts;
  };
  const getLinkDetails = (element: Element) => ready?.inspect(element);
  const configure = (options: Options) => {
    const config = readConfig(options, uniqueness, logger, debug);
    logger.report("onInstanceConfigured", {
      data: { config, getLinkDetails },
      detail: [config],
      message: "Instance configured. Computed configuration:",
    });
    signal.throwIfAborted();
    const pending = assemble(config, (parts) => {
      ready = parts;
    });
    configured = pending;
    return pending;
  };
  const runCommand = async (
    name: string,
    options: Option,
    settled: Promise<Ready>
  ) => {
    let parts: Ready;
    try {
      parts = await settled;
    } catch {
      broken = true;
      logger.warn(
        `An error during configuration is preventing the ${name} command from executing.`
      );
      return await stopped.promise;
    }
    const command = parts.commands.get(name);
    if (!command) {
      const names = [configureName, debugName, ...parts.commands.keys()];
      throw new Error(
        `The ${name} command does not exist. List of available commands: ${names.join(", ")}.`
      );
    }
    const usable = checked(name, command, options, logger.warn);
    signal.throwIfAborted();
    try {
      return await command.run(usable);
    } catch (error) {
      throw blame(
        toError(error instanceof Error ? error : String(error)),
        command.owner,
        `${name} command`
      );
    }
  };
  const announce = (commandName: string, options: Option) => {
    logger.report("onBeforeCommand", {
      data: { commandName, options },
      detail: [options],
      message: `Executing ${commandName} command. Options:`,
    });
    // A monitor can end consent before the command runs.
    signal.throwIfAborted();
  };
  const perform = async (name: string, options: Option) => {
    if (name === configureName) {
      if (configured) {
        throw new Error(
          "The library has already been configured and may only be configured once."
        );
      }
      announce(name, options);
      await configure(isOptions(options) ? options : {});
      return {};
    }
    if (!configured) {
      throw new Error(
        "The library must be configured first. Please do so by executing the configure command."
      );
    }
    announce(name, options);
    if (name === debugName) {
      const rule = exactRecord({ enabled: required(flag) });
      const { enabled } = checked(
        name,
        { rule, run: () => null },
        options,
        logger.warn
      );
      debug.set(enabled === true);
      return {};
    }
    return await runCommand(name, options, configured);
  };
  const execute = async (name: string, given?: Option): Promise<Options> => {
    const options = isMissing(given) ? {} : given;
    const data = { commandName: name, options };
    let result: Options = {};
    try {
      const raw = await perform(name, options);
      result = raw && isOptions(raw) ? raw : {};
    } catch (error) {
      const problem = toError(error instanceof Error ? error : String(error));
      if (signal.aborted) {
        return {};
      }
      if (isDeclined(problem)) {
        logger.warn(
          `The ${name} command could not fully complete. ${problem.message}`
        );
      } else {
        const named = prefixed(problem, instanceName);
        logger.report("onCommandRejected", {
          data: { ...data, error: named },
          detail: [named],
          level: "error",
          message: `${name} command was rejected. Error:`,
        });
        throw named;
      }
    }
    logger.report("onCommandResolved", {
      data: { ...data, result },
      detail: [result],
      message: `${name} command resolved. Result:`,
    });
    return result;
  };
  const instance = {
    execute(name: string, options?: Option) {
      const running = Promise.race([execute(name, options), stopped.promise]);
      const quiet = async () => {
        await Promise.allSettled([running]);
      };
      const isChoice = name === "setConsent" || name === configureName;
      void (isChoice ? choices : work).track(quiet());
      return running;
    },
    /** Wait for work that can finish without the visitor. */
    async flush() {
      await choices.settled();
      if (!broken && !ready?.pending()) {
        await work.settled();
      }
    },
  };
  logger.report("onInstanceCreated", {
    data: { instance: instance.execute },
    message: "Instance initialized.",
  });
  return instance;
};
export type Instance = ReturnType<typeof createInstance>;
