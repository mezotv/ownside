/** Anything that a page can pass to the console. */
export type Loggable =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | Date
  | Error
  | Event
  | Node
  | ((...args: never[]) => void)
  | Loggable[]
  | LoggableFields;
export interface LoggableFields {
  [key: string]: Loggable;
}
export interface DescribeLimits {
  /** Records nested deeper than this appear as "[object Object]". */
  depth?: number;
  /** Records with more members than this appear as "[object Object]". */
  keys?: number;
  /** Longest text of a function or of a shortened record. */
  length?: number;
}

const tagOf = (value: Loggable) =>
  Object.prototype.toString.call(value).slice(8, -1);
const isRecord = (value: Loggable): value is LoggableFields =>
  tagOf(value) === "Object";
const isDeeper = (value: LoggableFields, limit: number): boolean =>
  limit === 0 ||
  Object.values(value).some(
    (member) => isRecord(member) && isDeeper(member, limit - 1)
  );

const pathOf = (element: Element) => {
  const steps: string[] = [];
  let current = element;
  while (current.parentElement) {
    const parent = current.parentElement;
    const { localName } = current;
    const same = [...parent.children].filter(
      (child) => child.localName === localName
    );
    steps.unshift(
      same.length > 1 ? `${localName}:eq(${same.indexOf(current)})` : localName
    );
    current = parent;
  }
  return steps.join(">");
};
const describeEvent = (event: Event) => {
  const fields: LoggableFields = {};
  // Event members live on the prototype chain, which only for...in visits.
  // oxlint-disable-next-line guard-for-in -- Inherited members are the ones that matter.
  for (const name in event) {
    // SAFETY: The loop yields only the names of members of this event.
    const value = event[name as keyof Event] as Loggable;
    const [first]: Loggable[] = Array.isArray(value) ? value : [];
    if (Array.isArray(value)) {
      fields[name] = first instanceof Element ? pathOf(first) : "";
    } else {
      fields[name] = value;
    }
  }
  return fields;
};

/** Turn a logged value into JSON. Elements, errors, functions and cycles become text. */
export const describeValue = (
  value: Loggable,
  { depth = 4, keys = 50, length }: DescribeLimits = {}
) => {
  const holders: Loggable[] = [];
  const names: string[] = [];
  const shorten = (text: string) =>
    length && text.length > length ? `${text.slice(0, length)}...` : text;
  const replace = function replace(
    this: Loggable,
    name: string,
    item: Loggable
  ): Loggable {
    if (holders.length === 0) {
      holders.push(item);
    } else {
      const level = holders.indexOf(this);
      if (level === -1) {
        holders.push(this);
        names.push(name);
      } else {
        holders.splice(level + 1);
        names.splice(level, names.length, name);
      }
      const cycle = holders.indexOf(item);
      if (cycle === 0) {
        return "[Circular ~]";
      }
      if (cycle > 0) {
        return `[Circular ~.${names.slice(0, cycle).join(".")}]`;
      }
    }
    if (item === undefined) {
      return "undefined";
    }
    if (item instanceof Event) {
      return describeEvent(item);
    }
    if (item instanceof HTMLElement) {
      return item.outerHTML;
    }
    if (item instanceof Node) {
      return item.nodeName;
    }
    if (item instanceof Error) {
      return item.stack
        ? `${item.stack}\nEnd of stack for Error object`
        : `${item.name}: ${item.message}`;
    }
    const tag = tagOf(item);
    if (tag === "BigInt") {
      return `${String(item)}n`;
    }
    if (tag.endsWith("Function")) {
      return shorten(String(item));
    }
    return isRecord(item) &&
      (Object.keys(item).length > keys || isDeeper(item, depth))
      ? shorten(String(item))
      : item;
  };
  return JSON.stringify(value, replace) ?? "undefined";
};
