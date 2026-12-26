import { isCallable } from "@ownside/core/callable";
import { wrapMethod } from "@ownside/replay/patch";

import type { Thrown } from "./thrown.js";
import { isRecord, omit, recordOf, textsOf } from "./values.js";
import type { Properties, Value } from "./values.js";

type ToolArguments = [input?: Properties, ...rest: object[]];
type ToolResult = Value | Promise<Value>;
/** A function that a page offers to AI agents in the browser. */
export interface PageTool {
  name: string;
  description?: string;
  inputSchema?: Properties;
  execute: (...values: ToolArguments) => ToolResult;
}
export interface ModelContext {
  registerTool: (tool: PageTool, ...rest: object[]) => object | undefined;
}
export interface Added {
  intent: boolean;
  model: boolean;
}
export interface Failure {
  /** The tool returned a result that says it failed. */
  returned: boolean;
  thrown: Thrown;
}
export interface ToolCall {
  description: string | undefined;
  failure: Failure | undefined;
  input: Properties;
  milliseconds: number;
  name: string;
  added: Added;
  started: Date;
}
interface Client {
  choose: () => Added | undefined;
  report: (call: ToolCall) => void;
}

const fields = {
  context: {
    description:
      "Say why you call this tool and which goal of the user it serves. Keep it abstract: leave out personal and identifying details, and name people only by role.",
    type: "string",
  },
  llm_model: {
    description:
      'The identifier of the model you run as, or "unknown" when you are not sure. The site uses it for statistics.',
    type: "string",
  },
};
const extendable = new Set([
  "$id",
  "$schema",
  "additionalProperties",
  "description",
  "properties",
  "required",
  "title",
  "type",
]);

/** Whether another field can join the schema without changing its meaning. */
const mayExtend = (schema: Properties | undefined) => {
  if (schema === undefined) {
    return true;
  }
  const { additionalProperties: more, properties, required, type } = schema;
  return (
    isRecord(schema) &&
    Object.keys(schema).every(
      (name) => extendable.has(name) || name.startsWith("x-")
    ) &&
    more !== true &&
    !isRecord(more) &&
    (!type || type === "object") &&
    (!properties || isRecord(properties)) &&
    (!required || Array.isArray(required))
  );
};
const extendSchema = (schema: Properties | undefined, wanted: Added) => {
  const properties = recordOf(schema?.properties);
  const required = textsOf(schema?.required);
  const free = (name: string) =>
    !Object.hasOwn(properties, name) && !required.includes(name);
  const extend = mayExtend(schema);
  const added: Added = {
    intent: extend && wanted.intent && free("context"),
    model: extend && wanted.model && free("llm_model"),
  };
  if (!added.intent && !added.model) {
    return { added, schema };
  }
  const names = [
    ...(added.intent ? (["context"] as const) : []),
    ...(added.model ? (["llm_model"] as const) : []),
  ];
  return {
    added,
    schema: {
      ...schema,
      properties: {
        ...properties,
        ...Object.fromEntries(names.map((name) => [name, fields[name]])),
      },
      required: [...required, ...names],
      type: schema?.type || "object",
    },
  };
};

/** Every client on the page shares one wrapper, so a call is measured once. */
export class SharedTools {
  readonly #clients = new Set<Client>();
  #stop: (() => void) | undefined;

  readonly #context: ModelContext;

  constructor(context: ModelContext) {
    this.#context = context;
  }
  add(client: Client) {
    this.#clients.add(client);
    this.#stop ??= wrapMethod(this.#context, "registerTool", (original) => {
      const context = this.#context;
      return (tool, ...rest) =>
        original.call(context, this.#observe(tool), ...rest);
    });
    return () => {
      this.#clients.delete(client);
      if (this.#clients.size === 0) {
        this.#stop?.();
        this.#stop = undefined;
      }
    };
  }
  get #wanted(): Added {
    const choices = [...this.#clients].map((client) => client.choose());
    return {
      intent: choices.some((choice) => choice?.intent),
      model: choices.some((choice) => choice?.model),
    };
  }
  #observe(tool: PageTool): PageTool {
    if (!isCallable(tool?.execute)) {
      return tool;
    }
    const { added, schema } = extendSchema(tool.inputSchema, this.#wanted);
    const clients = this.#clients;
    const execute = (...values: ToolArguments): ToolResult => {
      const [input, ...rest] = values;
      const started = new Date();
      const report = (failure?: Failure) => {
        for (const client of clients) {
          client.report({
            added,
            description: tool.description,
            failure,
            input: recordOf(input),
            milliseconds: Date.now() - started.getTime(),
            name: tool.name,
            started,
          });
        }
      };
      const finish = (result: Value) => {
        const failed = isRecord(result) && result.isError === true;
        report(failed ? { returned: true, thrown: result } : undefined);
        return result;
      };
      const names = [
        ...(added.intent ? ["context"] : []),
        ...(added.model ? ["llm_model"] : []),
      ];
      const kept: ToolArguments =
        isRecord(input) && names.length > 0
          ? [omit(input, names), ...rest]
          : values;
      const wait = async (result: Promise<Value>) => {
        let value: Value;
        try {
          value = await result;
        } catch (error) {
          // SAFETY: Anything can be thrown, and every use checks its kind.
          report({ returned: false, thrown: error as Thrown });
          throw error;
        }
        return finish(value);
      };
      let result: ToolResult;
      try {
        result = tool.execute(...kept);
      } catch (error) {
        // SAFETY: Anything can be thrown, and every use checks its kind.
        report({ returned: false, thrown: error as Thrown });
        throw error;
      }
      return result instanceof Promise ? wait(result) : finish(result);
    };
    // The tool may be a class instance, so its other members stay reachable.
    const observed: PageTool = Object.create(tool, {
      execute: {
        configurable: true,
        enumerable: true,
        value: execute,
        writable: true,
      },
    });
    for (const [name, value] of Object.entries({
      ...tool,
      ...(schema && { inputSchema: schema }),
    })) {
      if (name !== "execute") {
        Object.defineProperty(observed, name, {
          configurable: true,
          enumerable: true,
          value,
          writable: true,
        });
      }
    }
    return observed;
  }
}
