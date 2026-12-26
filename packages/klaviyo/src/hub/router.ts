import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

export interface Entry {
  data: Fields;
  path: string;
}

/** The pages that the visitor went through. The browser keeps only the current one. */
export class Router {
  private cursor = 0;
  private entries: Entry[];
  private isDetour = false;
  private readonly onChange: (before: Entry) => void;
  private readonly transform: (path: string) => string;
  private readonly writesAddress: boolean;

  constructor({
    onChange,
    start,
    transform,
    writesAddress,
  }: {
    onChange: (before: Entry) => void;
    start: string;
    /** Some hubs have only a few of the pages. */
    transform: (path: string) => string;
    writesAddress: boolean;
  }) {
    this.entries = [{ data: {}, path: transform(start) }];
    this.onChange = onChange;
    this.transform = transform;
    this.writesAddress = writesAddress;
  }

  get current(): Entry {
    return this.entries[this.cursor] ?? { data: {}, path: "/" };
  }
  get canGoBack() {
    return this.cursor > 0;
  }

  private show(entries: Entry[], cursor: number, isDetour = false) {
    const before = this.current;
    this.entries = entries;
    this.cursor = cursor;
    this.isDetour = isDetour;
    if (this.writesAddress) {
      history.replaceState(
        undefined,
        "",
        `${location.pathname}${location.search}#k-hub${this.current.path}`
      );
    }
    this.onChange(before);
  }

  go(target: string, data?: Fields) {
    const path = this.transform(target);
    if (path !== this.current.path || data) {
      this.show(
        [...this.entries.slice(0, this.cursor + 1), { data: data ?? {}, path }],
        this.cursor + 1
      );
    }
  }

  back() {
    if (this.canGoBack) {
      this.show(this.entries, this.cursor - 1);
    }
  }

  replace(target: string, data: Fields = {}) {
    this.show(
      [
        ...this.entries.slice(0, this.cursor),
        { data, path: this.transform(target) },
      ],
      this.cursor
    );
  }

  /** Show a page that knows where the visitor was. A detour does not lead to another. */
  detour(target: string, data: Fields = {}, isForced = false) {
    if (this.isDetour && !isForced) {
      return;
    }
    const { data: own, path } = this.current;
    const previous = textOf(own.previousPath)
      ? {
          previousData: fieldsOf(own.previousData),
          previousPath: own.previousPath,
        }
      : { previousData: own, previousPath: path };
    this.show(
      [
        ...this.entries.slice(0, this.cursor),
        { data: { ...data, ...previous }, path: this.transform(target) },
      ],
      this.cursor,
      true
    );
  }

  /** Go back from a detour to the page before it. */
  resume(data: Fields) {
    this.replace(textOf(data.previousPath) ?? "/", fieldsOf(data.previousData));
  }
}
