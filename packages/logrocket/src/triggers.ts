import {
  arrayOf,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item } from "./items.js";
import { readSelector } from "./selectors.js";
import type { SelectorStep } from "./selectors.js";

export interface TriggerParam {
  name: string;
  operator: string;
  selectors: (readonly SelectorStep[] | undefined)[];
  strings: string[];
}
export interface Trigger {
  params: TriggerParam[];
  /** Parts of matching requests and responses that the match repeats. */
  requestPaths: string[];
  responsePaths: string[];
}
export interface CompoundTrigger {
  /** Names keep their case, because the server writes them in one way. */
  params: { name: string; operator: string; strings: string[] }[];
  type: string;
}
export interface Predicate {
  compoundTrigger?: CompoundTrigger | undefined;
  trigger?: Trigger | undefined;
}
export interface Filter extends Predicate {
  errorHash?: string | undefined;
  isErrorState: boolean;
  onlyMatchOnce: boolean;
  transaction?: { end: Predicate; start: Predicate } | undefined;
  type: string;
  uuid: string;
}
export interface RecordingCondition {
  rules: Filter[];
  samplingRate: number;
  uuid: string;
}

const selectorNames = new Set(["clickselector", "selector"]);
const readStrings = (value: Item) =>
  arrayOf(value)
    .filter((text) => isString(text) || isNumeric(text))
    .map(String);
const readParams = (value: Item) =>
  arrayOf(value).map((param) => {
    const { name, operator, strings } = itemsOf(param);
    return {
      name: stringOf(name) ?? "",
      operator: stringOf(operator) ?? "",
      strings: readStrings(strings),
    };
  });

/** Operators are written in several ways that mean the same. */
export const operatorName = (operator: string) =>
  operator.toLowerCase().replaceAll("_", "");

export const readTrigger = (value: Item): Trigger | undefined => {
  if (!isItems(value)) {
    return;
  }
  return {
    params: readParams(value.params).map((param) => {
      const name = param.name.toLowerCase();
      return {
        ...param,
        name,
        operator: operatorName(param.operator),
        selectors: selectorNames.has(name)
          ? param.strings.map(readSelector)
          : [],
      };
    }),
    requestPaths: readStrings(value.requestBodyJsonPaths),
    responsePaths: readStrings(value.responseBodyJsonPaths),
  };
};
export const readPredicate = (value: Item): Predicate => {
  const { compoundTrigger, trigger } = itemsOf(value);
  return {
    compoundTrigger: isItems(compoundTrigger)
      ? {
          params: readParams(compoundTrigger.params),
          type: (stringOf(compoundTrigger.type) ?? "").toLowerCase(),
        }
      : undefined,
    trigger: readTrigger(trigger),
  };
};
const isUsed = ({ compoundTrigger, trigger }: Predicate) =>
  compoundTrigger !== undefined || trigger !== undefined;
/** Older triggers name the start and end of a transaction in another way. */
const readEdge = (transaction: Item, edge: "end" | "start") => {
  const known = readPredicate(itemsOf(transaction)[edge]);
  return isUsed(known)
    ? known
    : { trigger: readTrigger(itemsOf(transaction)[`${edge}Trigger`]) };
};
const readFilter = (value: Item): Filter[] => {
  const fields = itemsOf(value);
  const uuid = stringOf(fields.uuid);
  if (uuid === undefined) {
    return [];
  }
  const start = readEdge(fields.transaction, "start");
  const end = readEdge(fields.transaction, "end");
  return [
    {
      ...readPredicate(value),
      errorHash: stringOf(fields.nrfHash),
      isErrorState: Boolean(fields.isErrorState),
      onlyMatchOnce: Boolean(fields.onlyMatchOnce),
      transaction: isUsed(start) && isUsed(end) ? { end, start } : undefined,
      type: stringOf(fields.type) ?? "",
      uuid,
    },
  ];
};
export const readFilters = (values: Item) =>
  arrayOf(values).flatMap(readFilter);
export const readConditions = (values: Item): RecordingCondition[] =>
  arrayOf(values).flatMap((value) => {
    const { rules, samplingRate, uuid } = itemsOf(value);
    const id = stringOf(uuid);
    return id === undefined
      ? []
      : [
          {
            rules: readFilters(rules),
            samplingRate: numericOf(samplingRate) ?? 0,
            uuid: id,
          },
        ];
  });

const units = new Map([
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
  ["ms", 1],
  ["s", 1000],
]);
/** Read a duration such as `30s`. A bare number is in milliseconds. */
export const readDuration = (text: string | undefined) => {
  const { unit, value } =
    /^\s*(?<value>[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(?<unit>[a-z]+)?\s*$/iu.exec(
      text ?? ""
    )?.groups ?? {};
  const factor = unit === undefined ? 1 : units.get(unit.toLowerCase());
  return value === undefined || factor === undefined
    ? undefined
    : Number(value) * factor;
};
