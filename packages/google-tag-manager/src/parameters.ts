import type { Parameter } from "./container.js";
import { constantOf } from "./container.js";
import { givenText } from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";

const reference = /\{\{(?<name>[^{}]+)\}\}/gu;
const single = /^\{\{(?<name>[^{}]+)\}\}$/u;

export type ReadVariable = (name: string) => LayerValue;

/** Fill in the variables of a text. A text that is one variable keeps its value. */
export const fillTemplate = (text: string, read: ReadVariable): LayerValue => {
  const name = single.exec(text)?.groups?.name;
  return name === undefined
    ? text.replaceAll(reference, (_match, key: string) => givenText(read(key)))
    : read(name);
};

export const resolveParameter = (
  { list, map, type, value = "" }: Parameter,
  read: ReadVariable
): LayerValue => {
  switch (constantOf(type)) {
    case "LIST": {
      return (list ?? []).map((item) => resolveParameter(item, read));
    }
    case "MAP": {
      return Object.fromEntries(
        (map ?? []).map((item) => [
          item.key ?? "",
          resolveParameter(item, read),
        ])
      );
    }
    case "BOOLEAN": {
      return value.includes("{{")
        ? fillTemplate(value, read)
        : value === "true";
    }
    case "INTEGER": {
      return value.includes("{{") ? fillTemplate(value, read) : Number(value);
    }
    default: {
      return fillTemplate(value, read);
    }
  }
};

export const resolveSettings = (
  parameters: readonly Parameter[] | undefined,
  read: ReadVariable
): LayerRecord =>
  Object.fromEntries(
    (parameters ?? []).map((item) => [
      item.key ?? "",
      resolveParameter(item, read),
    ])
  );

/** The text of a setting as the export has it, with its variables unfilled. */
export const rawText = (
  parameters: readonly Parameter[] | undefined,
  key: string
) => parameters?.find((item) => item.key === key)?.value ?? "";
