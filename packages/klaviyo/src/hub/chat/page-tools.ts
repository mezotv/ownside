import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

const listTime = 1000;

interface PageTool {
  name: string;
}
/** What a browser or a store offers agents that act for the visitor. */
interface ModelContext {
  executeTool: (tool: PageTool, input: Fields) => Promise<Value>;
  getTools: () => PageTool[] | Promise<PageTool[]>;
}
declare global {
  interface Document {
    modelContext?: Partial<ModelContext>;
  }
}

const listTools = async () => {
  const { modelContext } = document;
  if (
    !isCallable(modelContext?.getTools) ||
    !isCallable(modelContext.executeTool)
  ) {
    return [];
  }
  const { promise: nothing, resolve } = Promise.withResolvers<PageTool[]>();
  setTimeout(() => resolve([]), listTime);
  try {
    return await Promise.race([modelContext.getTools(), nothing]);
  } catch {
    return [];
  }
};

export const canUsePageTools = async (names: string[]) => {
  const tools = await listTools();
  const found = new Set(tools.map(({ name }) => name));
  return names.every((name) => found.has(name));
};

/** Run a tool of the page. The agent changes nothing more once the visitor has refused. */
export const usePageTool = async (
  signal: AbortSignal,
  name: string,
  input: Fields
) => {
  signal.throwIfAborted();
  const tools = await listTools();
  signal.throwIfAborted();
  const tool = tools.find((item) => item.name === name);
  const { modelContext } = document;
  if (!tool || !isCallable(modelContext?.executeTool)) {
    return { data: undefined, isError: true, text: undefined };
  }
  const answer = await modelContext.executeTool(tool, input);
  const reply = parseFields(textOf(answer)) ?? fieldsOf(answer);
  const data = reply.structuredContent;
  return {
    data: data ? fieldsOf(data) : undefined,
    isError: reply.isError === true,
    text: textOf(fieldsOf(listOf(reply.content)[0]).text),
  };
};
