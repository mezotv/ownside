import {
  callbackOf,
  copy,
  dataOf,
  isCallable,
  isFields,
  isPresent,
  isText,
  merge,
  toId,
} from "./values.js";
import type { Argument, Callback, Fields, Value } from "./values.js";

interface Call {
  callback?: Callback | undefined;
  options?: Value;
}
export interface PageCall extends Call {
  category?: Value;
  name?: Value;
  properties: Fields;
}
export interface TrackCall extends Call {
  name?: Value;
  properties: Value;
}
export interface IdentifyCall extends Call {
  traits?: Fields | undefined;
  userId?: string | null | undefined;
}
export interface GroupCall extends Call {
  groupId?: string | null | undefined;
  traits?: Fields | undefined;
}
export interface AliasCall extends Call {
  from?: string | null | undefined;
  to?: string | null | undefined;
}

/** Everything after the first function belongs to no argument. */
const splitCallback = (values: readonly Argument[], count: number) => {
  const given = values.slice(0, count);
  const index = given.findIndex((value) => isCallable(value));
  const data = (index === -1 ? given : given.slice(0, index)).map((value) =>
    dataOf(value)
  );
  return { callback: callbackOf(given[index]), data };
};
const optionsOf = (value: Value) => copy(value);

export const parsePage = (...values: Argument[]): PageCall => {
  const { callback, data } = splitCallback(values, 5);
  let [category, name, properties, options] = data;
  if (isFields(category)) {
    options = name;
    properties = category;
    category = undefined;
    name = undefined;
  } else if (isFields(name)) {
    options = properties;
    properties = name;
    name = undefined;
  }
  if (isText(category) && !isText(name)) {
    name = category;
    category = undefined;
  }
  const own = isFields(properties) ? copy(properties) : {};
  const title = isText(name) ? name : own.name;
  const section = isText(category) ? category : own.category;
  return {
    callback,
    category,
    name,
    options: optionsOf(options),
    properties: merge(own, {
      ...(Boolean(title) && { name: title }),
      ...(Boolean(section) && { category: section }),
    }),
  };
};

export const parseTrack = (...values: Argument[]): TrackCall => {
  const [name, ...rest] = values;
  const { callback, data } = splitCallback(rest, 3);
  const [properties, options] = data;
  return {
    callback,
    name: dataOf(name),
    options: optionsOf(options),
    properties: isPresent(properties) ? copy(properties) : {},
  };
};

/** identify and group take an ID, or start with the traits. */
const parseIdentity = (values: readonly Argument[]) => {
  const [first, ...rest] = values;
  const { callback, data } = splitCallback(rest, 3);
  const subject = dataOf(first);
  let id: Value = subject;
  let [traits, options] = data;
  if (isFields(subject) || subject === null) {
    id = null;
    options = traits;
    traits = subject;
  }
  return {
    callback,
    id: toId(id),
    options: optionsOf(options),
    traits: isFields(traits) ? copy(traits) : undefined,
  };
};
export const parseIdentify = (...values: Argument[]): IdentifyCall => {
  const { id, ...call } = parseIdentity(values);
  return { ...call, userId: id };
};
export const parseGroup = (...values: Argument[]): GroupCall => {
  const { id, ...call } = parseIdentity(values);
  return { ...call, groupId: id };
};

export const parseAlias = (...values: Argument[]): AliasCall => {
  const [target, ...rest] = values;
  const { callback, data } = splitCallback(rest, 3);
  let [from, options] = data;
  if (isFields(from) || from === null) {
    options = from;
    from = undefined;
  }
  return {
    callback,
    from: toId(from),
    options: optionsOf(options),
    to: toId(dataOf(target)),
  };
};
