import { isCallable } from "@ownside/core/callable";

import type { Exceptions } from "./exceptions.js";
import type { Feature, Host } from "./host.js";
import type { WebMcpOptions } from "./options.js";
import { describeThrown } from "./thrown.js";
import { redactToolText } from "./tool-redaction.js";
import { isError, isText, listOf, recordOf, textOf } from "./values.js";
import type { Properties, Value } from "./values.js";
import { SharedTools } from "./webmcp-tools.js";
import type { Failure, ModelContext, ToolCall } from "./webmcp-tools.js";

interface ToolDocument extends Document {
  modelContext?: ModelContext;
}
const shared = new WeakMap<ModelContext, SharedTools>();
const optionsOf = (given: boolean | WebMcpOptions | undefined) =>
  given
    ? {
        intent: given === true || given.intent !== false,
        model: given === true || given.model !== false,
      }
    : undefined;

const clean = (value: Value, limit: number, redact: boolean) => {
  const text = textOf(value)?.trim();
  return text
    ? (redact ? redactToolText(text) : text).slice(0, limit)
    : undefined;
};
const describeFailure = ({ returned, thrown }: Failure) => {
  let message = isText(thrown) ? thrown : String(thrown);
  let type = "Error";
  if (returned && !(thrown instanceof Node) && !(thrown instanceof Event)) {
    // SAFETY: Only a result record is reported as returned.
    const { content } = recordOf(thrown as Value);
    message = listOf(content)
      .map(recordOf)
      .filter((part) => part.type === "text")
      .flatMap((part) => textOf(part.text) ?? [])
      .join(" ");
  } else if (isError(thrown)) {
    ({ message } = thrown);
    type = thrown.name.trim() || "Error";
    if (type === "Error") {
      type = thrown.constructor.name || type;
    }
  }
  return {
    message: redactToolText(message || "Unknown error"),
    type: type.slice(0, 256),
  };
};

/** Report how AI agents use the tools that the page offers through WebMCP. */
export class WebMcp implements Feature {
  readonly #host: Host;
  readonly #exceptions: Exceptions;
  #stop: (() => void) | undefined;

  constructor(host: Host, exceptions: Exceptions) {
    this.#host = host;
    this.#exceptions = exceptions;
  }
  start() {
    this.onOptions();
  }
  onOptions(page: ToolDocument = document) {
    const { modelContext: context } = page;
    if (
      this.#stop ||
      !this.#host.config.capture_webmcp ||
      !isCallable(context?.registerTool)
    ) {
      return;
    }
    const tools = shared.get(context) ?? new SharedTools(context);
    shared.set(context, tools);
    this.#stop = tools.add({
      choose: () => optionsOf(this.#host.config.capture_webmcp),
      report: (call) => this.#report(call),
    });
  }
  dispose() {
    this.#stop?.();
    this.#stop = undefined;
  }

  #report({ added, failure, input, milliseconds, started, ...tool }: ToolCall) {
    const options = optionsOf(this.#host.config.capture_webmcp);
    if (!options) {
      return;
    }
    const problem = failure && describeFailure(failure);
    const identity: Properties = {
      $mcp_interface: "webmcp",
      $mcp_resource_name: tool.name,
      $mcp_server_name: location.hostname,
      $mcp_tool_description: tool.description,
      $mcp_tool_name: tool.name,
    };
    const properties: Properties = {
      ...identity,
      $mcp_duration_ms: milliseconds,
      $mcp_is_error: failure !== undefined,
      $mcp_source: "posthog_mcp_analytics",
    };
    if (problem) {
      properties.$mcp_error_message = problem.message;
      properties.$mcp_error_type = problem.type;
    }
    const intent = added.intent && clean(input.context, 2048, true);
    if (options.intent && intent && intent !== "{}") {
      properties.$mcp_intent = intent;
      properties.$mcp_intent_source = "context_parameter";
    }
    const model = added.model && clean(input.llm_model, 256, false);
    if (options.model && model && model.toLowerCase() !== "unknown") {
      properties.$mcp_llm_model = model;
      properties.$mcp_llm_model_source = "self_reported";
    }
    this.#host.capture("$mcp_tool_call", properties, { timestamp: started });
    if (failure && problem) {
      this.#reportError(failure, problem.message, identity);
    }
  }
  #reportError(failure: Failure, message: string, identity: Properties) {
    const list = failure.returned
      ? [
          {
            mechanism: {
              exception_id: 0,
              handled: true,
              synthetic: true,
              type: "generic",
            },
            type: "Error",
            value: message,
          },
        ]
      : describeThrown(failure.thrown, { handled: true }).$exception_list.map(
          (item) => ({ ...item, value: redactToolText(item.value) })
        );
    this.#exceptions.captureAutomatic({
      ...identity,
      $exception_level: "error",
      $exception_list: list,
      $exception_source: "mcp.tool_call",
    });
  }
}
