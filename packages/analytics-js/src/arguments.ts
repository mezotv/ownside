import type { EventContext, Integrations } from "./context.js";
import type { Id } from "./identity.js";
import { isQueuedPage, pageContext } from "./page.js";
import type { PageContext } from "./page.js";
import {
  fieldsOf,
  isCallable,
  isFields,
  isNumber,
  isPresent,
  isText,
} from "./values.js";
import type { Fields, Value } from "./values.js";

export type EventCallback = (context: EventContext) => void;
/** Anything a page can put in a queued call. */
export type Argument = Value | EventCallback;

/** Settings for one event. Unknown keys become part of the event context. */
export interface EventOptions extends Fields {
  anonymousId?: string | null;
  context?: Fields;
  integrations?: Integrations;
  timestamp?: Date | string;
  userId?: string | null;
}
type Options = EventOptions | EventCallback | null;
type Data = Fields | EventCallback | null;

export type TrackArguments =
  | [
      event: string,
      properties?: Data,
      options?: Options,
      listener?: EventCallback,
    ]
  | [event: Fields, options?: Options, listener?: EventCallback];
export type PageArguments = [
  category?: string | Data,
  name?: string | Data,
  properties?: Data,
  options?: Options,
  listener?: EventCallback,
];
export type IdentityArguments = [
  id?: string | number | Data,
  traits?: Data,
  options?: Options,
  listener?: EventCallback,
];
export type AliasArguments = [
  to: string | number,
  from?: string | number | Options,
  options?: Options,
  listener?: EventCallback,
];

const isCallback = (value: Argument) => isCallable<EventCallback>(value);
const callbackIn = (values: readonly Argument[]) => values.find(isCallback);
const dataAt = (values: readonly Argument[], index: number): Value => {
  const value = values[index];
  return isCallback(value) ? undefined : value;
};
const dataIn = (values: readonly Argument[]) =>
  values.map((_, index) => dataAt(values, index));

/** Split off the page record that a snippet recorded with the call. */
export const splitPage = (values: readonly Argument[]) => {
  const last = dataAt(values, values.length - 1);
  if (!isQueuedPage(last)) {
    return { page: undefined, values };
  }
  const page: PageContext = pageContext(last);
  return { page, values: values.slice(0, -1) };
};

export const parseTrack = (values: readonly Argument[]) => {
  const [first, second, third] = dataIn(values.slice(0, 4));
  const name = isFields(first) ? first.event : first;
  if (!isText(name) || !name) {
    throw new Error("Event missing");
  }
  const listener = callbackIn(values);
  if (isFields(first)) {
    const { properties } = first;
    if (isPresent(properties) && !isFields(properties)) {
      throw new Error(".properties is not an object");
    }
    // An object without options falls back to the third argument.
    const options = isCallable(values[1]) ? third : second;
    return {
      listener,
      name,
      options: fieldsOf(options),
      properties: properties ?? {},
    };
  }
  return {
    listener,
    name,
    options: fieldsOf(third),
    properties: fieldsOf(second),
  };
};

const pageNames = (values: readonly Value[], strict: boolean) => {
  const [first, second] = values;
  const texts = values.filter(isText);
  if (texts.length === 1) {
    return { category: null, name: texts[0] ?? null };
  }
  if (strict) {
    return texts.length === 2
      ? {
          category: isText(first) ? first : null,
          name: isText(second) ? second : null,
        }
      : { category: null, name: null };
  }
  return { category: texts[0] ?? null, name: texts[1] ?? null };
};

/** Current rule: the position of a single record decides what it is. */
const pageRecords = (values: readonly Value[]) => {
  const records = values.filter(isFields);
  const [first = {}, second = {}] = records;
  if (records.length === 1 && !isFields(values[2]) && isFields(values[3])) {
    return { options: first, properties: {} };
  }
  return records.length > 2
    ? { options: {}, properties: {} }
    : { options: second, properties: first };
};

export const parsePage = (values: readonly Argument[]) => {
  const data = dataIn(values.slice(0, 5));
  return {
    listener: callbackIn(values),
    ...pageNames(data, true),
    ...pageRecords(data),
  };
};

/** Older rule: null holds the place of a record once a name is present. */
export const parseLegacyPage = (values: readonly Argument[]) => {
  const data = dataIn(values.slice(0, 5));
  const names = pageNames(data, false);
  const records = data.filter(
    (value) => isFields(value) || (names.name !== null && value === null)
  );
  return {
    listener: callbackIn(values),
    ...names,
    options: fieldsOf(records[1]),
    properties: fieldsOf(records[0]),
  };
};

export interface IdentityCall {
  id: Id;
  listener: EventCallback | undefined;
  options: Fields;
  traits: Fields;
}
export type IdentityParser = (
  values: readonly Argument[],
  current: () => Id
) => IdentityCall;

/** Current rule: identifier, traits and options in order. The first may be left out. */
export const parseIdentity: IdentityParser = (values, current) => {
  const end = values.findIndex(isCallback);
  const data = dataIn(end === -1 ? values : values.slice(0, end));
  const [first] = data;
  const named = isText(first) || isNumber(first);
  const rest = named || !isPresent(first) ? data.slice(1) : data;
  return {
    id: named ? String(first) : current(),
    listener: callbackIn(values),
    options: fieldsOf(rest[1]),
    traits: fieldsOf(rest[0]),
  };
};

/** Older rule: the first text or number anywhere is the identifier. */
export const parseLegacyIdentity: IdentityParser = (values, current) => {
  const data = dataIn(values);
  const named = data.find(isText) ?? data.find(isNumber)?.toString();
  const id = named ?? current();
  const records = data.filter(
    (value) => isFields(value) || (id !== null && value === null)
  );
  return {
    id,
    listener: callbackIn(values),
    options: fieldsOf(records[1]),
    traits: fieldsOf(records[0]),
  };
};

export const parseAlias = (values: readonly Argument[]) => {
  const data = dataIn(values.slice(0, 4)).map((value, index) =>
    index < 2 && isNumber(value) ? String(value) : value
  );
  const [to, from = null] = data.filter(isText);
  return {
    from,
    listener: callbackIn(values),
    options: data.find(isFields) ?? {},
    to,
  };
};
