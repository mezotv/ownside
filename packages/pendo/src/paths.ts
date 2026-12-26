import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isText } from "@ownside/core/values";

/** Read a value deep inside data of the server. */
export const at = (source: Value, path: string): Value => {
  let current = source;
  for (const name of path.split(".")) {
    current = isFields(current) ? current[name] : undefined;
  }
  return current;
};
export const fieldsAt = (source: Value, path: string): Fields =>
  fieldsOf(at(source, path));
export const textAt = (source: Value, path: string) => {
  const found = at(source, path);
  return isText(found) && found ? found : undefined;
};
/** The value of a named parameter of a guide action. */
export const parameterOf = (parameters: Value, name: string): Value =>
  Array.isArray(parameters)
    ? fieldsOf(parameters.find((item) => fieldsOf(item).name === name)).value
    : undefined;
