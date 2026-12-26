import type { RecordedEvent } from "./encoder.js";
import {
  arrayOf,
  guarded,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  member,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import { matchesParam, operators } from "./operators.js";
import { matchesPath, readSelector } from "./selectors.js";
import type { PathStep } from "./selectors.js";
import { operatorName } from "./triggers.js";
import type { CompoundTrigger, Predicate, TriggerParam } from "./triggers.js";

export type MatchedEvent = Pick<RecordedEvent, "data" | "type">;
/** Progress of the triggers that need more than one event. */
export interface CompoundState {
  clicks: (key: string) => number;
  hasTimer: (key: string) => boolean;
  setClicks: (key: string, count: number) => void;
}
const noState: CompoundState = {
  clicks: () => 0,
  hasTimer: () => false,
  setClicks: () => {
    // Recording triggers do not count clicks across events.
  },
};
/** `timer` means that the match completes after a time on the page. */
export type Outcome = "match" | "timer" | undefined;

const someValue = (values: Item[], { operator, strings }: TriggerParam) => {
  const test = operators.get(operator);
  return values.some((value) =>
    strings.some((wanted) => guarded(() => test?.(value, wanted)))
  );
};
type Read = (data: Items) => Item[];
type Test = (data: Items, param: TriggerParam) => boolean;
const reading =
  (read: Read): Test =>
  (data, param) =>
    someValue(read(data).filter(Boolean), param);
const field = (name: string) => reading((data) => [data[name]]);
const numberField =
  (name: string): Test =>
  (data, param) =>
    someValue([data[name]].filter(isNumeric), param);

const bodyText = ({ body }: Items) => {
  if (isString(body)) {
    return [body];
  }
  const isRecord =
    isItems(body) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(body));
  return isRecord ? [JSON.stringify(body)] : [];
};
const printable = (value: Item) => guarded(() => String(value));
/** A trait is written as `name:value`, with colons inside of either part replaced. */
const matchesTrait: Test = ({ traits }, param) =>
  param.strings.some((wanted) => {
    const [name = "", value = ""] = wanted
      .split(":")
      .map((part) => part.replaceAll("\u001A", ":"));
    const known = Object.entries(itemsOf(traits)).find(
      ([key]) => key.toLowerCase() === name.toLowerCase()
    );
    return (
      known !== undefined &&
      someValue([known[1]], { ...param, strings: [value] })
    );
  });

const pathOf = (data: Items): PathStep[] =>
  arrayOf(data.nodePath).map((step) => {
    const { classList, id, nodeName, nthChild } = itemsOf(step);
    return {
      classList: arrayOf(classList).filter(isString),
      nodeName: stringOf(nodeName) ?? "",
      ...(isString(id) && { id }),
      ...(isNumeric(nthChild) && { nthChild }),
    };
  });
const elementNames = ["class", "id", "selector", "tag", "text"];
const elementTests: Record<string, Test> = Object.fromEntries(
  elementNames.map((name) => [name, () => false])
);
const eventTests = {
  CustomEvent: { event_name: field("eventName") },
  Identify: { usertrait: matchesTrait },
  "browser.MouseEvent": {
    clickcomponent: reading(({ componentTree }) => arrayOf(componentTree)),
    clickselector: (data, { selectors }) =>
      selectors.some((selector) => matchesPath(pathOf(data), selector)),
    clicktext: field("text"),
  },
  "browser.NavigationEvent": { href: field("href") },
  // The elements of these events are matched by the visibility tracker.
  "browser.NodeChangeEvent": elementTests,
  "browser.NodeInitEvent": elementTests,
  "core.Exception": { messagetext: field("message") },
  "core.LogEvent": {
    logtype: field("logLevel"),
    messagetext: ({ args }, param) => {
      const values = arrayOf(args);
      const text = values.map(printable).filter(Boolean).join(" ");
      return values.length > 0 && someValue([text], param);
    },
  },
  "network.RequestEvent": { request_body: reading(bodyText) },
  "network.ResponseEvent": {
    duration: numberField("duration"),
    method: field("method"),
    response_body: reading(bodyText),
    status: numberField("status"),
    url: field("url"),
  },
  "redux.ReduxAction": {
    action: reading(({ action }) => [member(action, "type")]),
  },
} satisfies Record<string, Record<string, Test>>;
const tests: ReadonlyMap<string, Record<string, Test>> = new Map(
  Object.entries(eventTests)
);

/** Keep the parameters that an event can answer. An empty list matches nothing. */
export const relevantParams = (
  type: string,
  params: readonly TriggerParam[]
) => {
  const known = tests.get(type);
  if (!known) {
    return params;
  }
  const present = params.filter(({ name }) => name in known);
  const missing = params.filter(
    ({ name, operator, strings }) =>
      !(name in known) && strings.length > 0 && operator !== "any"
  );
  const belongsElsewhere = missing.some(({ name }) =>
    [...tests].some(
      ([other, names]) =>
        other !== type &&
        name in names &&
        present.some((param) => param.name in names)
    )
  );
  return belongsElsewhere ? [] : present;
};
const matchesParams = (
  { data, type }: MatchedEvent,
  params: readonly TriggerParam[]
) =>
  params.length > 0 &&
  params.every((param) => {
    const test = tests.get(type)?.[param.name];
    return (
      test !== undefined &&
      operators.has(param.operator) &&
      (param.strings.length === 0 || test(data, param))
    );
  });

const clickParams = new Map([
  ["COMPONENT_NAME_IS", "clickcomponent"],
  ["SELECTOR_IS", "clickselector"],
  ["TEXT_IS", "clicktext"],
]);
const kinds = [
  ["double", "doubleVal", "customEventPropDouble"],
  ["string", "stringVal", "customEventPropString"],
  ["bool", "boolVal", "customEventPropBool"],
] as const;

type Param = CompoundTrigger["params"][number];
const matchesProperty = (data: Items, params: ReadonlyMap<string, Param>) => {
  const normalized = (name: string) => {
    const param = params.get(name);
    return param && { ...param, operator: operatorName(param.operator) };
  };
  if (!matchesParam(normalized("customEvent"), data.eventName)) {
    return false;
  }
  const wanted = params.get("customEventPropType")?.strings[0];
  if (wanted === "") {
    return true;
  }
  const kind = kinds.find(([name]) => name === wanted);
  if (!kind) {
    return false;
  }
  const [, list, param] = kind;
  return Object.entries(itemsOf(data.eventProperties)).some(
    ([name, variant]) =>
      matchesParam(normalized("customEventPropName"), name) &&
      arrayOf(member(variant, list)).some((value) =>
        matchesParam(normalized(param), String(value))
      )
  );
};
const clickParam = ({ strings }: Param, name: string): TriggerParam => ({
  name,
  operator: "eq",
  selectors: name === "clickselector" ? strings.map(readSelector) : [],
  strings,
});
type Params = ReadonlyMap<string, Param>;
const evaluateTime = (event: MatchedEvent, params: Params): Outcome => {
  const url = params.get("url");
  const href = url && {
    ...url,
    name: "href",
    operator: operatorName(url.operator),
    selectors: [],
  };
  if (!href || !matchesParams(event, [href])) {
    return;
  }
  return params.get("time")?.strings[0] ? "timer" : "match";
};
const evaluateClicks = (
  event: MatchedEvent,
  params: Params,
  key: string,
  state: CompoundState
): Outcome => {
  const click = params.get("click");
  const count = params.get("count");
  const name = clickParams.get(click?.operator ?? "");
  if (!click || !count || !name) {
    return;
  }
  const test = operators.get(count.operator.toLowerCase());
  const [wanted] = count.strings;
  if (
    !test ||
    wanted === undefined ||
    !matchesParams(event, [clickParam(click, name)])
  ) {
    return;
  }
  const clicks = state.clicks(key) + 1;
  state.setClicks(key, clicks);
  return test(clicks, wanted) ? "match" : undefined;
};
const evaluateCompound = (
  event: MatchedEvent,
  trigger: CompoundTrigger,
  key: string,
  state: CompoundState
): Outcome => {
  const params = new Map(trigger.params.map((param) => [param.name, param]));
  switch (trigger.type) {
    case "timeonpage": {
      return state.hasTimer(key) ? undefined : evaluateTime(event, params);
    }
    case "clickedcount": {
      return evaluateClicks(event, params, key, state);
    }
    case "customeventwithproperty": {
      return matchesProperty(event.data, params) ? "match" : undefined;
    }
    default: {
      return undefined;
    }
  }
};

/** Test one event. The key identifies the progress of a compound trigger. */
export const evaluate = (
  event: MatchedEvent,
  { compoundTrigger, trigger }: Predicate,
  key = "",
  state = noState
): Outcome => {
  if (trigger) {
    return matchesParams(event, relevantParams(event.type, trigger.params))
      ? "match"
      : undefined;
  }
  return compoundTrigger
    ? guarded(() => evaluateCompound(event, compoundTrigger, key, state))
    : undefined;
};
