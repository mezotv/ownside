import type { Items } from "./items.js";

/** Parse a query. A name that appears more than once gives a list. */
export const parseQuery = (query: string): Items => {
  const parameters = new URLSearchParams(query.trim().replace(/^[?#&]/u, ""));
  return Object.fromEntries(
    [...new Set(parameters.keys())].filter(Boolean).map((name) => {
      const values = parameters.getAll(name);
      return [name, values.length === 1 ? values[0] : values];
    })
  );
};
export const stringifyQuery = (values: Items) => {
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      const missing = item === undefined || Object(item) === item;
      parameters.append(name, missing ? "" : String(item));
    }
  }
  return parameters.toString().replaceAll("+", "%20");
};
