import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { inDays } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import type { Memory } from "./memory.js";
import { NAMES } from "./names.js";
import { describePageLog } from "./page-log-data.js";
import type { Site } from "./site.js";
import { capValue, encodeText } from "./text.js";

const kinds = new Set(["ERROR", "WARNING"]);
const shorten = (message: string) =>
  message.length <= 120
    ? message
    : `${message.slice(0, 80)}...${message.slice(-37)}`;
const add = (
  { failures }: Memory,
  message: string,
  type: string,
  count: number
) => {
  const known = failures.list.get(message);
  if (known) {
    known.count += count;
  } else if (failures.list.size >= 50) {
    failures.overflow += 1;
  } else {
    failures.list.set(message, { count, message, type });
  }
};
/** Remember a problem with the queue. The next page log reports it. */
export const rememberFailure = (
  memory: Memory,
  message: string,
  type: string
) => {
  if (isText(message) && kinds.has(type)) {
    add(memory, shorten(message.replaceAll(/\[\d+\]/gu, "[]")), type, 1);
  }
};

/** Send one description of the page. Insider uses it to find integration errors. */
export const sendPageLog = (site: Site, queue: () => Fields[] | undefined) => {
  const { hosts, memory, network, store } = site;
  const { list, overflow } = memory.failures;
  memory.failures = { list: new Map(), overflow: 0 };
  const failures = [...list.values()];
  const count = (name: "ec" | "sc") => {
    const { ec, sc } = {
      ec: 0,
      sc: 0,
      ...fieldsOf(store.get(NAMES.hitStatus)),
    };
    const status = { ec: Number(ec) || 0, sc: Number(sc) || 0 };
    status[name] += 1;
    store.set(NAMES.hitStatus, status, { expires: inDays(1) });
  };
  const entries = queue();
  const payload: Fields = {
    ...describePageLog(site),
    ...(entries && {
      ws: {
        e: failures.slice(0, 10).map((failure) => ({
          m: failure.message,
          n: failure.count,
          t: failure.type,
        })),
        eo: Math.max(0, failures.length - 10) + overflow,
        ql: entries.length,
        qp: entries.filter(({ processed }) => processed).length,
        qt: entries.slice(0, 19).map(({ type }) => capValue(type, 32)),
      },
    }),
  };
  network.postJson(
    hosts.pageLog,
    { data: encodeText(JSON.stringify(payload)) },
    {},
    ({ ok, text }) => {
      if (ok) {
        count("sc");
        return;
      }
      memory.failures.overflow += overflow;
      for (const failure of failures) {
        add(memory, failure.message, failure.type, failure.count);
      }
      count("ec");
      debug("[LogTracking] %s", LEVEL.warning, text);
    }
  );
};
