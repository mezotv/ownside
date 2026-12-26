import { copyItem } from "./data-layer.js";
import {
  isItems,
  isProcedure,
  isWord,
  itemList,
  itemsOf,
  memberAt,
  memberOf,
  wordOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import { ensureGlobal, namedMembers } from "./page.js";
import type { AdobeHost } from "./page.js";
import type {
  BuiltIn,
  EventRun,
  ModuleRun,
  Trigger,
} from "./satellite-types.js";
import type { ExtensionFactory } from "./satellite.js";
import { configOverrides } from "./web-sdk-overrides.js";
import { deletePath, mergeDeep } from "./web-sdk-paths.js";

/** Run a command of Adobe's Web SDK, as `window.alloy` does. */
export type WebSdkCommand = (command: string, options?: Items) => Promise<Item>;
/** Create a Web SDK instance that is not configured yet. */
export type WebSdkFactory = (name: string) => WebSdkCommand;

export const webSdkExtensionVersion = "2.37.0";

type Queue = [(result: Item) => void, (error: Error) => void, Item[]];
type Monitor = Record<string, (...details: Item[]) => void>;
interface MonitoredHost extends AdobeHost {
  __alloyMonitors?: Monitor[];
  __alloyNS?: string[];
}
interface QueuedCommand {
  push?: (entry: Queue) => void;
  q?: Queue[];
}
const replayed = [
  "onBeforeCommand",
  "onInstanceConfigured",
  "onInstanceCreated",
] as const;

/** Mark events that the extension sends. */
const label = (content: Items, next: Item) => {
  const details = itemsOf(memberAt(content, "xdm.implementationDetails"));
  details.name = `${String(details.name)}/reactor`;
  details.version = `${String(details.version)}+${webSdkExtensionVersion}`;
  if (isProcedure(next)) {
    // SAFETY: The function takes the event that is about to be sent.
    return (next as (given: Items) => Item)(content);
  }
};

/** Data that rules build step by step before they send it. */
const createVariables = () => {
  const values = new Map<string, Items>();
  const keys = new Map<string, string>();
  return {
    find: (id: string, name: string): Items =>
      values.get(id) ?? values.get(keys.get(name) ?? name) ?? {},
    keyOf(id: string, name: string) {
      if (!id) {
        return keys.get(name) ?? name;
      }
      if (name) {
        const early = values.get(name);
        if (!keys.has(name) && early && name !== id) {
          values.set(id, mergeDeep(values.get(id) ?? {}, early));
          values.delete(name);
        }
        keys.set(name, id);
      }
      return id;
    },
    values,
  };
};

/** The Web SDK extension. The application supplies the Web SDK itself. */
export const createWebSdkExtension =
  (create?: WebSdkFactory): ExtensionFactory =>
  ({ company, page, turbineFor }) => {
    const turbine = turbineFor("adobe-alloy");
    const { logger } = turbine;
    const settings = turbine.getExtensionSettings();
    const { stage } = turbine.environment;
    // SAFETY: Both added members are optional.
    const host = page.host as MonitoredHost;
    const globals = namedMembers(host);
    const preinstalled = itemsOf(settings.libraryCode).type === "preinstalled";
    const instances = new Map<string, WebSdkCommand>();
    const variables = createVariables();
    const completed: Trigger[] = [];

    const earlier: { details: Item[]; name: string }[] = [];
    const recorder: Monitor = Object.fromEntries(
      replayed.map((name) => [
        name,
        (...details: Item[]) => {
          const command = memberOf(details[0], "commandName");
          if (name !== "onBeforeCommand" || command === "configure") {
            earlier.push({ details, name });
          }
        },
      ])
    );
    const monitors = ensureGlobal(page, host, "__alloyMonitors", []);
    monitors.push(recorder);
    page.undo(() => {
      const index = monitors.indexOf(recorder);
      if (index !== -1) {
        monitors.splice(index, 1);
      }
    });

    const edgeConfigOf = ({
      developmentEdgeConfigId,
      edgeConfigId,
      stagingEdgeConfigId,
    }: Items) =>
      (stage === "development" && developmentEdgeConfigId) ||
      (stage === "staging" && stagingEdgeConfigId) ||
      edgeConfigId;
    /** Configure errors belong to the SDK's own log. */
    const attempt = async (work: Promise<Item>) => {
      try {
        await work;
      } catch (error) {
        logger.error(String(error));
      }
    };
    const connect = (instance: Items) => {
      const name = wordOf(instance.name, "alloy");
      // SAFETY: The page's snippet stores its queue on the function with this name.
      const existing = globals[name] as Item;
      if (preinstalled) {
        instances.set(name, (command, options) => {
          // SAFETY: The page loads the Web SDK under this name.
          const run = globals[name] as Item;
          if (!isProcedure(run)) {
            throw new Error(`The Web SDK "${name}" is not on the page.`);
          }
          // SAFETY: Every Web SDK instance takes a command and its options.
          return (run as WebSdkCommand)(command, options);
        });
        return;
      }
      if (!create) {
        logger.error("The Web SDK extension needs the `webSdk` option.");
        return;
      }
      const run = create(name);
      instances.set(name, run);
      const {
        developmentEdgeConfigId: _development,
        edgeConfigId: _production,
        name: _name,
        onBeforeEventSend,
        stagingEdgeConfigId: _staging,
        ...options
      } = instance;
      page.track(
        attempt(
          run("configure", {
            ...options,
            datastreamId: edgeConfigOf(instance),
            debugEnabled: turbine.debugEnabled,
            edgeConfigOverrides: configOverrides(options, stage),
            onBeforeEventSend: (content: Items) =>
              label(content, onBeforeEventSend),
            orgId: options.orgId || company.orgId,
          })
        )
      );
      turbine.onDebugChanged((enabled) => {
        page.track(attempt(run("setDebug", { enabled })));
      });
      // SAFETY: The snippet is a function with a queue. Other functions lack it.
      const queued = existing as QueuedCommand | undefined;
      if (isProcedure(existing) && queued?.q) {
        const answer = async ([resolve, reject, args]: Queue) => {
          const [command, given] = args;
          try {
            resolve(await run(String(command), itemsOf(given)));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        };
        const queue = queued.q;
        const waiting = [...queue];
        Object.assign(queue, {
          push: (entry: Queue) => {
            page.track(answer(entry));
          },
        });
        for (const entry of waiting) {
          page.track(answer(entry));
        }
      } else {
        const names = ensureGlobal(page, host, "__alloyNS", []);
        if (!names.includes(name)) {
          names.push(name);
          page.undo(() => {
            names.splice(names.indexOf(name), 1);
          });
        }
        Object.assign(host, { [name]: run });
        page.undo(() => {
          if (globals[name] === run) {
            Reflect.deleteProperty(host, name);
          }
        });
      }
    };
    for (const instance of itemList(settings.instances)) {
      if (isItems(instance)) {
        connect(instance);
      }
    }
    const instanceOf = (name: Item, purpose: string) => {
      const instance = instances.get(wordOf(name));
      if (!instance) {
        throw new Error(
          `Failed to ${purpose} for instance "${wordOf(name)}". No matching instance was configured with this name.`
        );
      }
      return instance;
    };

    const sendEvent: ModuleRun = (given) => {
      const { instanceName, ...options } = given;
      const instance = instanceOf(instanceName, "send event");
      const details: Items = {
        ...options,
        edgeConfigOverrides: configOverrides(given, stage),
      };
      for (const name of ["data", "xdm"]) {
        if (options[name]) {
          details[name] = copyItem(options[name]);
        }
      }
      return (async () => {
        const result = await instance("sendEvent", details);
        for (const trigger of completed) {
          trigger(itemsOf(result));
        }
      })();
    };
    const setConsent: ModuleRun = (given) => {
      const { consent, identityMap, instanceName } = given;
      const options: Items = {
        consent,
        edgeConfigOverrides: configOverrides(given, stage),
      };
      if (identityMap) {
        options.identityMap = identityMap;
      }
      return instanceOf(instanceName, "set consent")("setConsent", options);
    };
    const updateVariable: ModuleRun = (given, event) => {
      const { customCode, data, transforms } = given;
      const key = variables.keyOf(
        wordOf(given.dataElementId),
        wordOf(given.dataElementName)
      );
      let kept = variables.values.get(key) ?? {};
      for (const [path, transform] of Object.entries(itemsOf(transforms))) {
        if (memberOf(transform, "clear")) {
          kept = deletePath(kept, path);
        }
      }
      const eventsPath = "__adobe.analytics.events";
      const before = memberAt(kept, eventsPath);
      const next = mergeDeep(mergeDeep({}, kept), itemsOf(data));
      const after = memberAt(next, eventsPath);
      if (before && after && before !== after) {
        itemsOf(memberAt(next, "__adobe.analytics")).events =
          `${String(before)},${String(after)}`;
      }
      variables.values.set(key, next);
      if (isProcedure(customCode)) {
        // SAFETY: The custom code takes the variable and the event of the rule.
        (customCode as (content: Items, source: Items) => void)(next, event);
      }
      // Older rules spell this service with a capital letter.
      const adobe = itemsOf(next.__adobe);
      if (adobe.audienceManager) {
        adobe.audiencemanager = adobe.audienceManager;
        delete adobe.audienceManager;
      }
    };
    const identityMap: ModuleRun = (given) => {
      const result: Items = {};
      for (const [namespace, identifiers] of Object.entries(given)) {
        const kept = itemList(identifiers).filter((identifier) => {
          const id = memberOf(identifier, "id");
          return isWord(id) && id.length > 0;
        });
        if (kept.length) {
          result[namespace] = kept;
        } else {
          logger.log(
            `The ${namespace} namespace was removed from the identity map because it contains no identifiers.`
          );
        }
      }
      return result;
    };
    const monitor: EventRun = ({ name }, trigger) => {
      const wanted = wordOf(name);
      const listener = (...details: Item[]) => trigger(itemsOf(details[0]));
      monitors.push({ [wanted]: listener });
      for (const call of earlier) {
        if (call.name === wanted) {
          listener(...call.details);
        }
      }
    };
    /** Actions that hand their settings to a command of the same purpose. */
    const forward =
      (command: string): ModuleRun =>
      (given) => {
        const { instanceName, ...options } = given;
        return instanceOf(instanceName, "run a command")(command, options);
      };
    const modules = new Map<string, BuiltIn>([
      [
        "actions/applyPropositions",
        {
          displayName: "Apply propositions",
          name: "apply-propositions",
          run: forward("applyPropositions"),
        },
      ],
      [
        "actions/applyResponse",
        {
          displayName: "Apply response",
          name: "apply-response",
          run: forward("applyResponse"),
        },
      ],
      [
        "actions/evaluateRulesets",
        {
          displayName: "Evaluate rulesets",
          name: "evaluate-rulesets",
          run: forward("evaluateRulesets"),
        },
      ],
      [
        "actions/sendEvent",
        { displayName: "Send event", name: "send-event", run: sendEvent },
      ],
      [
        "actions/setConsent",
        { displayName: "Set consent", name: "set-consent", run: setConsent },
      ],
      [
        "actions/updateVariable",
        {
          displayName: "Update variable",
          name: "update-variable",
          run: updateVariable,
        },
      ],
      [
        "dataElements/identityMap",
        { displayName: "Identity map", name: "identity-map", run: identityMap },
      ],
      [
        "dataElements/variable",
        {
          displayName: "Variable",
          name: "variable",
          run: ({ dataElementId, dataElementName }) =>
            variables.find(wordOf(dataElementId), wordOf(dataElementName)),
        },
      ],
      [
        "dataElements/xdmObject",
        {
          displayName: "XDM object",
          name: "xdm-object",
          run: ({ data }) => data,
        },
      ],
      [
        "events/monitor",
        {
          displayName: "Monitoring hook triggered",
          event: monitor,
          name: "monitor-triggered",
        },
      ],
      [
        "events/sendEventComplete",
        {
          displayName: "Send event complete",
          event: (_, trigger) => completed.push(trigger),
          name: "send-event-complete",
        },
      ],
    ]);
    return {
      displayName: "Adobe Experience Platform Web SDK",
      use: (path) =>
        modules.get(
          path.replace(/^.*\/lib\//u, "").replace(/(?:\/index)?\.js$/u, "")
        ),
    };
  };
