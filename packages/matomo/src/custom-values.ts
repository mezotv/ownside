import { fieldsOf, listOf, parseValue } from "@ownside/core/values";

import type { CookieJar } from "./cookie-jar.js";
import type { Label, Scalar } from "./types.js";
import { encode } from "./url.js";

const longest = 200;
/** "visit", "page" and "event", or the numbers 2 and 3 from older snippets. */
export type VariableScope = "visit" | "page" | "event" | 2 | 3;
export type CustomVariable = [name: string, value: string];
type Variables = Record<string, CustomVariable>;

const parameter = (name: string, values: Variables) =>
  Object.keys(values).length > 0
    ? `&${name}=${encode(JSON.stringify(values))}`
    : "";

/** Custom variables and custom dimensions of one tracker. */
export class CustomValues {
  readonly #jar: CookieJar;
  #dimensions: Record<string, string> = {};
  #event: Variables = {};
  #page: Variables = {};
  #visit: Variables | undefined;
  storesVisit = false;

  constructor(jar: CookieJar) {
    this.#jar = jar;
  }

  #readVisit() {
    const stored = fieldsOf(parseValue(this.#jar.readOwn("cvar")));
    return Object.fromEntries(
      Object.entries(stored).map(([index, entry]): [string, CustomVariable] => {
        const [name, value] = listOf(entry);
        return [index, [String(name ?? ""), String(value ?? "")]];
      })
    );
  }

  /** The cookie prefix changed, so the stored variables did too. */
  reload() {
    if (this.#visit) {
      this.#visit = this.#readVisit();
    }
  }

  #scope(scope: VariableScope): Variables | undefined {
    switch (scope) {
      case "event": {
        return this.#event;
      }
      case "page":
      case 3: {
        return this.#page;
      }
      case "visit":
      case 2: {
        this.#visit ??= this.#readVisit();
        return this.#visit;
      }
      default: {
        return undefined;
      }
    }
  }

  setVariable(index: Label, name: Scalar, value: Scalar, scope: VariableScope) {
    if (name === undefined || !(Number(index) > 0)) {
      return;
    }
    const variables = this.#scope(scope);
    if (variables) {
      variables[index] = [
        String(name).slice(0, longest),
        String(value ?? "").slice(0, longest),
      ];
    }
  }

  variable(index: Label, scope: VariableScope) {
    const found = this.#scope(scope)?.[index];
    return found && found[0] !== "" ? found : false;
  }

  clearVariables(scope: VariableScope) {
    if (scope === "event") {
      this.#event = {};
    } else if (scope === "page" || scope === 3) {
      this.#page = {};
    } else {
      this.#visit = {};
    }
  }

  setDimension(id: Label, value: Scalar) {
    const index = Math.trunc(Number(id));
    if (index > 0) {
      this.#dimensions[index] = String(value ?? "");
    }
  }

  dimension(id: Label) {
    return this.#dimensions[Math.trunc(Number(id))];
  }

  deleteDimension(id: Label) {
    const { [Math.trunc(Number(id))]: _removed, ...rest } = this.#dimensions;
    this.#dimensions = rest;
  }

  /** Dimensions for a request, without those that the request sets itself. */
  dimensionParameters(handled: ReadonlySet<string>) {
    return Object.entries(this.#dimensions)
      .filter(([id]) => !handled.has(id))
      .map(([id, value]) => `&dimension${id}=${encode(value)}`)
      .join("");
  }

  variableParameters(sessionTimeout: number) {
    const result = `${parameter("cvar", this.#page)}${parameter("e_cvar", this.#event)}`;
    if (!this.#visit) {
      return result;
    }
    const visit = parameter("_cvar", this.#visit);
    // Matomo learns once that a variable was deleted.
    this.#visit = Object.fromEntries(
      Object.entries(this.#visit).filter(([, [name, value]]) => name && value)
    );
    if (this.storesVisit) {
      this.#jar.writeOwn("cvar", JSON.stringify(this.#visit), sessionTimeout);
    }
    return `${result}${visit}`;
  }
}
