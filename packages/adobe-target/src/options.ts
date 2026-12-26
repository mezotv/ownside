/** Values that commands accept. Unlike JSON data, options can hold callbacks. */
export type Callback = (...args: never[]) => void;
export type Option =
  | string
  | number
  | boolean
  | null
  | undefined
  | Date
  | Callback
  | Option[]
  | Options;
export interface Options {
  [key: string]: Option;
}

const tag = (value: Option) => Object.prototype.toString.call(value);

/** Accept any object that is not a list. */
export const isOptions = (value: Option): value is Options =>
  tag(value) === "[object Object]";
export const isMissing = (value: Option): value is null | undefined =>
  value === null || value === undefined;
export const isWritten = (value: Option): value is string =>
  tag(value) === "[object String]";
export const isFilled = (value: Option): value is string =>
  isWritten(value) && value.length > 0;
export const isCount = (value: Option): value is number =>
  tag(value) === "[object Number]" && !Number.isNaN(value);
export const isHandler = (value: Option): value is Callback =>
  tag(value).endsWith("Function]");

/** Give options the type that the rule before this call has checked. */
export const accepted = <Result>(options: Options): Options & Result =>
  // SAFETY: The caller has checked the options with the rule for this type.
  options as Options & Result;
