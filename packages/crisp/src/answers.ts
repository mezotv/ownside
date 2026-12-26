import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createAnswerSheet } from "./sheets.js";
import type { SheetHost } from "./sheets.js";
import { readStamp, writeStamp } from "./stamps.js";
import type { Wire } from "./wire.js";

/** Questions from the visitor that the service answers in a sheet. */
export const createAnswers = (
  wire: Wire,
  host: SheetHost,
  onOpen: () => void
) => {
  const recent = ["overlay", wire.options.websiteId, "browse", "recent"];
  let question = 0;
  const ask = (query: string) => {
    question = Math.max(question + 1, Date.now());
    const id = String(question);
    wire.socket.emit("overlay:answer:search", {
      from: "visitor",
      id,
      search: { locale: host.locale(), query },
    });
    return id;
  };
  const sheet = createAnswerSheet(host, ask, {
    read: () => (readStamp(...recent) ?? "").split("\n").filter(Boolean),
    write: (queries) => writeStamp(queries.join("\n"), ...recent),
  });
  const on = (name: string, run: (data: Fields) => void) =>
    wire.socket.on(`overlay:answer:search:${name}`, (data) =>
      run({ ...data, id: String(data.id) })
    );
  on("partial", (data) =>
    sheet.partial(data, textOf(fieldsOf(data.partial).chunk) ?? "")
  );
  on("processed", (data) =>
    sheet.processed(data, textOf(fieldsOf(data.result).text))
  );
  on("sources", (data) =>
    sheet.sources(data, listOf(fieldsOf(data.result).sources).map(fieldsOf))
  );
  return {
    open() {
      sheet.open();
      onOpen();
    },
  };
};
