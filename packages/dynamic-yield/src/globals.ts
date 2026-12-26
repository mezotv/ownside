import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

type PageFunction = (...values: Value[]) => void;
interface PageObject {
  [name: string]: Value | PageFunction | PageObject | PageObject[];
}
type PageValue = PageObject[string];

const page = () => {
  const host: Window = window;
  // SAFETY: Every value is checked before it is used.
  return host as Window & PageObject;
};
const isPageObject = (value: PageValue): value is PageObject =>
  value instanceof Object;

/** A global of the page, or a member of one: `dataLayer` or `app.user.id`. */
export const readGlobal = (path: string): PageValue => {
  let value: PageValue = page();
  for (const part of path.trim().split(".")) {
    if (!isPageObject(value)) {
      return undefined;
    }
    value = value[part];
  }
  return value;
};
export const globalFunction = (name: string) => {
  const value = readGlobal(name);
  return isCallable(value) ? value : undefined;
};
/** Add to a list of the page. Returns whether there is one. */
export const pushGlobal = (
  name: string,
  item: Value,
  { create = false } = {}
) => {
  if (create && !readGlobal(name)) {
    page()[name] = [];
  }
  const list = readGlobal(name);
  if (!isPageObject(list)) {
    return false;
  }
  const { push } = list;
  if (!isCallable(push)) {
    return false;
  }
  push.call(list, item);
  return true;
};
