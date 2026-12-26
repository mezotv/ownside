import { replyText } from "@ownside/core/request";
import { parseValue } from "@ownside/core/values";

import {
  isItems,
  isProcedure,
  isWord,
  itemList,
  itemsOf,
  wordOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type {
  ModuleRun,
  RuleEvent,
  Satellite,
  Turbine,
} from "./satellite-types.js";
import type { ScriptHook, ScriptRequest } from "./satellite.js";

const token = `${"$"}{reactorCallbackId}`;
/** Script elements with these types hold data, so they stay in the markup. */
const inert = /json|template|text\/(?!javascript|ecmascript)/iu;

const scriptIn = (element: HTMLScriptElement): ScriptRequest => {
  const { src, ...attributes } = Object.fromEntries(
    [...element.attributes].map(({ name, value }) => [name, value])
  );
  return {
    attributes,
    code: element.textContent ?? "",
    ...(src !== undefined && { src }),
  };
};
/** Take the scripts out of markup and give the rest to the page. */
const writeMarkup = (
  markup: string,
  { onScript, signal }: Pick<CodeParts, "onScript" | "signal">
) => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  const scripts: ScriptRequest[] = [];
  for (const element of template.content.querySelectorAll("script")) {
    if (!inert.test(element.type)) {
      scripts.push(scriptIn(element));
      element.remove();
    }
  }
  const nodes = [...template.content.childNodes];
  document.body.append(template.content);
  return {
    nodes,
    async run() {
      for (const script of scripts) {
        // A script of the application can end consent.
        if (signal.aborted) {
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- Scripts in markup run in the order of the markup.
        await onScript(script);
      }
    },
  };
};

/** Adobe hosts markup in a script that registers it. The script itself never runs. */
const registration =
  /_satellite\.__registerScript\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*,\s*(?<markup>"(?:[^"\\]|\\.)*")/u;
const registeredMarkup = (text: string) => {
  const markup = registration.exec(text)?.groups?.markup;
  const value = markup ? parseValue(markup) : undefined;
  return isWord(value) ? value : text;
};

const longestMarkup = 5_000_000;
const load = async (address: string, signal: AbortSignal) => {
  const response = await fetch(address, { signal });
  if (!response.ok) {
    throw new Error(`Could not load ${address}.`);
  }
  const text = await replyText(response, longestMarkup, signal);
  if (text === undefined) {
    throw new Error(`The answer of ${address} is too large.`);
  }
  return registeredMarkup(text);
};

export interface CodeParts {
  bodyReady: () => Promise<Item>;
  onScript: ScriptHook;
  signal: AbortSignal;
  satellite: Satellite;
  turbine: Turbine;
  undo: (task: () => void) => void;
}

/** Run the code and the markup that a rule holds. */
export const createCustomCode = ({
  bodyReady,
  onScript,
  satellite,
  signal,
  turbine,
  undo,
}: CodeParts): ModuleRun => {
  const waiting = new Map<
    string,
    { reject: (reason?: Error) => void; resolve: () => void }
  >();
  const registered = new Map<string, string>();
  let count = 0;
  const finish = (id: number | string, outcome: "reject" | "resolve") => {
    const handlers = waiting.get(String(id));
    waiting.delete(String(id));
    handlers?.[outcome]();
  };
  Object.assign(satellite, {
    __registerScript: (name: string, code: string) => {
      registered.set(name, code);
    },
    _onCustomCodeFailure: (id: number | string) => finish(id, "reject"),
    _onCustomCodeSuccess: (id: number | string) => finish(id, "resolve"),
  });

  const writeHtml = async (source: string, external: boolean) => {
    let markup = source;
    let done: Promise<Item> | undefined;
    if (source.includes(token)) {
      const { promise, reject, resolve } = Promise.withResolvers<Item>();
      waiting.set(String(count), {
        reject,
        resolve: () => resolve(null),
      });
      markup = source.replaceAll(token, String(count));
      count += 1;
      done = promise;
    }
    if (!document.body) {
      await bodyReady();
    }
    if (signal.aborted) {
      return;
    }
    const { nodes, run } = writeMarkup(markup, { onScript, signal });
    undo(() => {
      for (const node of nodes) {
        node.remove();
      }
    });
    const scripts = run();
    if (external) {
      await scripts;
    }
    await Promise.all([scripts, done]);
  };
  const runExternal = async (
    source: string,
    language: Item,
    event: RuleEvent
  ) => {
    if (language === "html") {
      const known = [...registered].find(([name]) => source.includes(name));
      const markup = known?.[1] ?? (await load(source, signal));
      await writeHtml(turbine.replaceTokens(markup, event), true);
      return;
    }
    await onScript({ attributes: {}, code: "", src: source });
  };

  return ({ isExternal, language, source }, event) => {
    if (!source) {
      return;
    }
    if (isProcedure(source)) {
      const run = source;
      // SAFETY: The code of an action takes the event, its target and a promise constructor.
      const code = run as (
        given: RuleEvent,
        target: Item,
        promise: PromiseConstructor
      ) => Item;
      return (async () => {
        await code.call(event.element, event, event.target, Promise);
      })();
    }
    const text = wordOf(source);
    if (isExternal) {
      return runExternal(text, language, event);
    }
    if (language === "html") {
      return writeHtml(text, false);
    }
    return (async () => {
      await onScript({ attributes: {}, code: text });
    })();
  };
};

/** Start the rules that listen for a direct call. */
export const createDirectCall =
  (satellite: Satellite): ModuleRun =>
  ({ detail, identifier }) => {
    if (!isWord(identifier) || !identifier) {
      return;
    }
    const entries = itemList(itemsOf(detail).eventObjectEntries);
    if (!entries.length) {
      satellite.track?.(identifier);
      return;
    }
    const result: Items = {};
    for (const entry of entries) {
      if (isItems(entry)) {
        result[String(entry.key)] = entry.value;
      }
    }
    satellite.track?.(identifier, result);
  };
