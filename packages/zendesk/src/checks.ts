import { isFields, isFlag, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export type Check = (value: Value) => boolean;
/** Rules for the members of a page setting. */
export interface Rules {
  [name: string]: Check | Rules;
}
const isRule = (rule: Check | Rules): rule is Check =>
  Object.prototype.toString.call(rule).endsWith("Function]");

export const among =
  (...choices: readonly string[]): Check =>
  (value) =>
    isText(value) && choices.includes(value);
export const between =
  (least: number, most: number): Check =>
  (value) =>
    isNumber(value) && value >= least && value <= most;
export const flag: Check = isFlag;
export const color: Check = (value) =>
  isText(value) && CSS.supports("color", value);
export const text: Check = isText;

/** Keep the members that follow the rules, and explain the others. */
export const accept = (
  value: Value,
  rules: Rules,
  path: string,
  note: (message: string) => void
): Fields => {
  if (!isFields(value)) {
    note(`${path} needs an object here.`);
    return {};
  }
  const kept: Fields = {};
  for (const [name, member] of Object.entries(value)) {
    const rule = Object.hasOwn(rules, name) ? rules[name] : undefined;
    const place = `${path}.${name}`;
    if (!rule) {
      note(`${place} is unknown and has no effect.`);
    } else if (!isRule(rule)) {
      kept[name] = accept(member, rule, place, note);
    } else if (rule(member)) {
      kept[name] = member;
    } else {
      note(`${place} has a value that is not supported.`);
    }
  }
  return kept;
};

/** Combine two settings. The second one wins. */
export const merge = (first: Fields, second: Fields): Fields => {
  const merged = { ...first };
  for (const [name, value] of Object.entries(second)) {
    const before = merged[name];
    merged[name] =
      isFields(before) && isFields(value) ? merge(before, value) : value;
  }
  return merged;
};
