import { inspect, isError, member } from "./detail.js";
import type { Detail } from "./detail.js";
import type { Exception } from "./events.js";
import { exceptionFromError } from "./exceptions.js";
import type { Integration } from "./options.js";
import type { StackParser } from "./stack.js";

const errorsOf = (error: Error): Detail[] | undefined => {
  const errors = member(error, "errors");
  return Array.isArray(errors) ? errors : undefined;
};

/** Add the causes of an error and the members of an error group to its event. */
class Chain {
  exceptions: Exception[];
  readonly #parser: StackParser;
  readonly #key: string;
  readonly #limit: number;
  constructor(
    exceptions: Exception[],
    parser: StackParser,
    key: string,
    limit: number
  ) {
    this.exceptions = exceptions;
    this.#parser = parser;
    this.#key = key;
    this.#limit = limit;
  }
  follow(error: Error, exception: Exception, id: number) {
    if (this.exceptions.length > this.#limit) {
      return;
    }
    const linked: [string, Detail][] = [
      [this.#key, member(error, this.#key)],
      ...(errorsOf(error) ?? []).map((item, index): [string, Detail] => [
        `errors[${index}]`,
        item,
      ]),
    ];
    for (const [source, item] of linked) {
      if (isError(item)) {
        exception.mechanism = {
          handled: true,
          type: "auto.core.linked_errors",
          ...exception.mechanism,
          exception_id: id,
        };
        if (errorsOf(error)) {
          exception.mechanism.is_exception_group ??= true;
        }
        const child = exceptionFromError(this.#parser, item);
        const childId = this.exceptions.length;
        child.mechanism = {
          exception_id: childId,
          handled: true,
          parent_id: id,
          source,
          type: "chained",
        };
        this.exceptions = [child, ...this.exceptions];
        this.follow(item, child, childId);
      }
    }
  }
}

export const linkedErrorsIntegration = (
  options: { key?: string; limit?: number } = {}
): Integration => ({
  name: "LinkedErrors",
  preprocessEvent(event, hint, client) {
    const values = event.exception?.values;
    const last = values?.at(-1);
    const thrown = inspect(hint.originalException);
    if (values && last && isError(thrown)) {
      const chain = new Chain(
        values,
        client.getOptions().stackParser,
        options.key || "cause",
        options.limit || 5
      );
      chain.follow(thrown, last, 0);
      event.exception = { ...event.exception, values: chain.exceptions };
    }
  },
});
