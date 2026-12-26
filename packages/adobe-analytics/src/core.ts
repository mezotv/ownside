import { createCustomCode, createDirectCall } from "./core-code.js";
import { createConditions } from "./core-conditions.js";
import { createElements } from "./core-elements.js";
import { createEvents } from "./core-events.js";
import { createLifecycle } from "./core-lifecycle.js";
import { createVisits } from "./core-visits.js";
import type { Item } from "./items.js";
import type { BuiltIn, ModuleRun } from "./satellite-types.js";
import type { ExtensionFactory } from "./satellite.js";

const displayNames = new Map([
  ["events/libraryLoaded", "Library Loaded (Page Top)"],
  ["events/domReady", "DOM Ready"],
  ["conditions/newReturningVisitor", "New/Returning Visitor"],
  ["conditions/path", "Path Without Query String"],
  ["conditions/pathAndQuerystring", "Path And Query String"],
  ["actions/directCall", "Trigger Direct Call"],
  ["dataElements/domAttribute", "DOM Attribute"],
  ["dataElements/javascriptTools", "JavaScript Tools"],
  ["dataElements/javascriptVariable", "JavaScript Variable"],
]);
const spaced = (file: string) =>
  file.replaceAll(/[A-Z]/gu, (letter) => ` ${letter}`);
const titleOf = (path: string, file: string) =>
  displayNames.get(path) ??
  spaced(file).replace(/^./u, (letter) => letter.toUpperCase());

/** These modules count the visit when they load, even if they never run. */
const countsVisits = new Set([
  "conditions/landingPage",
  "conditions/maxFrequency",
  "conditions/newReturningVisitor",
  "conditions/pageViews",
  "conditions/sessions",
  "conditions/timeOnSite",
  "conditions/trafficSource",
  "dataElements/visitorBehavior",
]);
const once = <Result>(create: () => Result) => {
  let known: { result: Result } | undefined;
  return () => {
    known ??= { result: create() };
    return known.result;
  };
};

/** The Core extension: general events, conditions, data elements and custom code. */
export const createCore: ExtensionFactory = ({
  onScript,
  page,
  satellite,
  turbineFor,
}) => {
  const turbine = turbineFor("core");
  const { host, signal, undo } = page;
  const { warn } = turbine.logger;
  const lifecycle = once(() => createLifecycle(page, satellite));
  const visits = once(() => createVisits(host, warn));
  const events = new Map(
    Object.entries(createEvents({ lifecycle, page, satellite, turbine }))
  );
  const bodyReady = () => {
    const { promise, resolve } = Promise.withResolvers<Item>();
    document.addEventListener("DOMContentLoaded", () => resolve(null), {
      once: true,
      signal,
    });
    return promise;
  };
  const tables = once(
    () =>
      new Map<string, Map<string, ModuleRun>>([
        [
          "actions",
          new Map([
            [
              "customCode",
              createCustomCode({
                bodyReady,
                onScript,
                satellite,
                signal,
                turbine,
                undo,
              }),
            ],
            ["directCall", createDirectCall(satellite)],
          ]),
        ],
        [
          "conditions",
          new Map(Object.entries(createConditions({ host, visits, warn }))),
        ],
        [
          "dataElements",
          new Map(Object.entries(createElements({ host, turbine, visits }))),
        ],
      ])
  );
  return {
    displayName: "Core",
    use(path): BuiltIn | undefined {
      const [file = "", kind = ""] = path
        .replace(/\.js$/u, "")
        .split("/")
        .toReversed();
      const key = `${kind}/${file}`;
      const names = {
        displayName: titleOf(key, file),
        name: spaced(file).replaceAll(" ", "-").toLowerCase(),
      };
      if (kind === "events") {
        const event = events.get(file)?.();
        return event && { ...names, event };
      }
      const run = tables().get(kind)?.get(file);
      if (run && countsVisits.has(key)) {
        visits();
      }
      return run && { ...names, run };
    },
  };
};
