/** Tell an option that is a function from one that is data. */
export const isCallable = <Value>(
  value: Value
): value is Extract<Value, (...args: never[]) => void> =>
  Object.prototype.toString.call(value).endsWith("Function]");
