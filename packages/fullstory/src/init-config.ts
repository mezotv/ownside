import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { EventEntry } from "./api-types.js";
import { kinds } from "./kinds.js";
import type { AttributeRule } from "./settings.js";

const actions = ["erase", "maskText", "scrubUrl", "scrubCss"];
const targets = ["any", "exclude", "mask"];
const types = new Set(["static", "prefix"]);

/** What a page adds to the settings of the account before the recording starts. */
export interface InitConfig {
  env: Fields;
  rules: Fields[];
}

const isRule = (value: Value): value is Fields => {
  const { action, name, tag, target, type = "static" } = fieldsOf(value);
  return (
    isText(name) &&
    isText(tag) &&
    targets.includes(String(target)) &&
    actions.includes(String(action)) &&
    types.has(String(type))
  );
};

export const readInitConfig = (value: Value, known?: InitConfig) => {
  if (!isFields(value)) {
    return;
  }
  const { attributeBlocklist } = fieldsOf(value.privacy);
  return {
    env: { ...known?.env, ...fieldsOf(value.env) },
    rules: [
      ...(known?.rules ?? []),
      ...listOf(attributeBlocklist).filter(isRule),
    ],
  } satisfies InitConfig;
};

export const initRules = ({ rules }: InitConfig): AttributeRule[] =>
  rules.map(({ action, name, tag, target, type }) => ({
    action: actions.indexOf(String(action)),
    name: String(name),
    prefix: type === "prefix",
    tag: String(tag),
    target: targets.indexOf(String(target)),
  }));

export const initEvent = ({ env, rules }: InitConfig): EventEntry => ({
  Args: [
    "privacy",
    [
      "attributeBlocklist",
      rules.map(({ action, name, tag, target, type }) => [
        target,
        tag,
        name,
        action,
        type,
      ]),
    ],
    "env",
    Object.entries(env).map(([name, value]) => [
      name,
      isText(value) ? value : JSON.stringify(value),
    ]),
  ],
  Kind: kinds.init,
});
