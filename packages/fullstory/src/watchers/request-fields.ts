import { isFields, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { any, one, Position } from "./field-position.js";
import type { Path } from "./field-position.js";

const redacted = "__fs__redacted";
const trimmed = "_fs_trimmed_values";

const parsePath = (line: string): Path | undefined => {
  const parts = line
    .trim()
    .split("/")
    .map((part) => part.trim());
  const isValid = parts.every(
    (part) => part === one || part === any || (part && !part.includes(one))
  );
  return isValid ? parts : undefined;
};

/** Everything is allowed. */
export const allFields: Path[] = [[any]];

/** Read the fields that an account allows. A list with a mistake allows nothing. */
export const parsePaths = (lines: string[]) => {
  const paths = lines.map(parsePath);
  return paths.every(isPresent) ? paths.filter(isPresent) : undefined;
};

const isRecord = (value: Value): value is Fields | Value[] =>
  Array.isArray(value) || isFields(value);

/** Copy a value without what the rules do not allow, and only up to a length. */
class FieldFilter {
  #length = 0;
  #isFull = false;
  readonly #maximum: number;

  constructor(maximum: number) {
    this.#maximum = maximum;
  }

  copy(value: Value, positions: Position[]): Value {
    if (!isRecord(value)) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((item, index) =>
        this.#field(String(index), item, positions)
      );
    }
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        this.#field(name, item, positions),
      ])
    );
  }

  #field(name: string, value: Value, positions: Position[]) {
    const next = positions.map((position) => position.enter(name));
    const isAllowed = next.every((position) =>
      position.allows(isRecord(value))
    );
    const kept = isAllowed ? value : redacted;
    this.#length += name.length + 2;
    if (isRecord(kept)) {
      this.#length += 2;
    } else {
      this.#length += isPresent(kept) ? String(kept).length : 4;
    }
    if (this.#length >= this.#maximum) {
      const isFirst = !this.#isFull;
      this.#isFull = true;
      return isFirst ? trimmed : undefined;
    }
    return this.copy(kept, next);
  }
}

const allowsAll = (paths: Path[]) =>
  paths.some((path) => path.every((part) => part === any));

/**
 * Write a value as JSON with the fields that every rule allows. A value outside of any
 * field has no name, so only rules that allow everything keep it.
 */
export const filterFields = (value: Value, rules: Path[][], maximum: number) =>
  JSON.stringify(
    isRecord(value) || rules.every(allowsAll)
      ? new FieldFilter(maximum).copy(
          value,
          rules.map((paths) => new Position(paths))
        )
      : redacted
  );
