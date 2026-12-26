import { quietly } from "@ownside/core/async";
import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { aroundCall } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { CreateWatcher } from "../scope.js";

const feature = 19;

/** The proposed interface for tools that a page offers to an assistant. */
interface ModelContext extends EventTarget {
  executeTool?: (tool: string | Fields, ...rest: Value[]) => Promise<Value>;
  getTools?: () => Promise<Fields[]>;
}

/** Record which tools a page offers and when one is used. */
export const watchTools: CreateWatcher = (scope) => {
  const { listen, record, scrub, signal, view } = scope;
  // SAFETY: Only a check. Few browsers have this field.
  const { modelContext } = view.document as Document & {
    modelContext?: ModelContext;
  };
  record(kinds.features, [feature, Boolean(modelContext)]);
  if (!modelContext) {
    return;
  }
  const known = new Set<string>();
  const describe = ({ description, name, origin, title }: Fields) => {
    const label = textOf(name);
    const source = textOf(origin) ?? "";
    const key = `${source}\0${label}`;
    if (label && !known.has(key)) {
      known.add(key);
      record(kinds.tool, [
        label,
        textOf(title) ?? "",
        textOf(description) ?? "",
        source && scrub.url(source),
      ]);
    }
  };
  const read = async () => {
    const tools = isCallable(modelContext.getTools)
      ? await quietly(modelContext.getTools())
      : undefined;
    if (!signal.aborted) {
      for (const tool of tools ?? []) {
        describe(fieldsOf(tool));
      }
    }
  };
  listen(modelContext, ["toolchange"], () => {
    void read();
  });
  aroundCall(scope, modelContext, "executeTool", (_context, [tool]) => {
    const name = isText(tool) ? tool : textOf(fieldsOf(tool).name);
    if (name) {
      record(kinds.toolCall, [name]);
    }
  });
  void read();
};
