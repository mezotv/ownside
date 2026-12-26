import {
  fieldsOf,
  isDate,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The original stops after this many values, so that a huge object cannot block the page. */
const maximumValues = 1499;
const suffixed = /^(?<name>.*)_(?<type>(?:bool|date|int|obj|real|str)s?)$/su;
const validName = /^[a-z_][\w\\-]*$/iu;

export interface Described {
  properties: Fields;
  schema: Fields;
}

const cleanName = (name: string) =>
  validName.test(name)
    ? name
    : name.replaceAll(/^[^a-z_]+|[^\w]/giu, "") || name;

const isoDate = (value: Value) => {
  if (!isPresent(value)) {
    return null;
  }
  const date = isDate(value) ? value : new Date(String(value));
  return Number.isNaN(date.getTime())
    ? (textOf(value) ?? null)
    : date.toISOString();
};

/** Remember the records on the way to a value, so that a loop becomes a note about its path. */
class Walk {
  #left = maximumValues;
  readonly #open: Map<Fields, string>;

  constructor(root: Fields) {
    this.#open = new Map([[root, ""]]);
  }

  take() {
    this.#left -= 1;
    return this.#left >= 0;
  }

  loop(value: Fields) {
    const path = this.#open.get(value);
    return path === undefined
      ? undefined
      : `<cyclic reference to ${path || "(root)"}>`;
  }

  enter<Result>(value: Fields, path: string, run: () => Result) {
    this.#open.set(value, path);
    try {
      return run();
    } finally {
      this.#open.delete(value);
    }
  }
}

type Reader = (source: Fields, walk: Walk, path: string) => Described;

const join = (path: string, name: string) => (path ? `${path}.${name}` : name);

const describeList = (
  list: Fields[],
  walk: Walk,
  path: string,
  read: Reader
): [Value[], Value[]] => {
  const values: Value[] = [];
  const types: Value[] = [];
  for (const [index, item] of list.entries()) {
    const loop = walk.loop(item);
    if (loop) {
      values.push(loop);
      types.push(undefined);
    } else {
      const { properties, schema } = read(item, walk, `${path}[${index}]`);
      values.push(properties);
      types.push(schema);
    }
  }
  return [values, types];
};

const describeValue = (
  value: Value,
  type: string | undefined,
  walk: Walk,
  path: string,
  read: Reader
): [Value, Value] => {
  if (isFields(value)) {
    const loop = walk.loop(value);
    if (loop) {
      return [loop, undefined];
    }
    const { properties, schema } = read(value, walk, path);
    return [properties, schema];
  }
  const list = listOf(value);
  if (list.length > 0 && list.every(isFields)) {
    return describeList(list, walk, path, read);
  }
  if (type === "date" || isDate(value)) {
    return [isoDate(value), type];
  }
  return Array.isArray(value) && (type === "dates" || value.every(isDate))
    ? [value.map(isoDate), type]
    : [value, type];
};

/** The first version of the API names a type at the end of the property name. */
const readSuffixed: Reader = (source, walk, path) =>
  walk.enter(source, path, () => {
    const properties: Fields = {};
    const schema: Fields = {};
    for (const [key, value] of Object.entries(source)) {
      if (!walk.take()) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      const cleaned = cleanName(key);
      const { name = cleaned, type } = suffixed.exec(cleaned)?.groups ?? {};
      const [described, kind] = describeValue(
        value,
        type,
        walk,
        join(path, name),
        readSuffixed
      );
      properties[name] = described;
      if (kind) {
        schema[name] = kind;
      }
    }
    return { properties, schema };
  });

const convertDates = (value: Value): Value => {
  if (isDate(value)) {
    return isoDate(value);
  }
  return Array.isArray(value) && value.some(isDate)
    ? value.map(isoDate)
    : value;
};

/** The second version keeps names and takes types from a separate record. */
const readTyped = (
  source: Fields,
  types: Fields,
  walk: Walk,
  path: string
): Described =>
  walk.enter(source, path, () => {
    const properties: Fields = {};
    const schema: Fields = {};
    for (const [name, value] of Object.entries(source)) {
      if (!walk.take()) {
        break;
      }
      const type = types[name];
      if (!isFields(value)) {
        properties[name] = convertDates(value);
        if (type) {
          schema[name] = type;
        }
        continue;
      }
      const loop = walk.loop(value);
      if (loop) {
        properties[name] = loop;
        continue;
      }
      const inner = readTyped(value, fieldsOf(type), walk, join(path, name));
      properties[name] = inner.properties;
      if (type) {
        schema[name] = inner.schema;
      }
    }
    return { properties, schema };
  });

/** Describe a copy of what the page passed, which can refer to the original record. */
export const describeProperties = (
  source: Fields,
  types?: Fields,
  original = source
) =>
  types
    ? readTyped(source, types, new Walk(original), "")
    : readSuffixed(source, new Walk(original), "");
