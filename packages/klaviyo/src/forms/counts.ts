import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  numberOf,
  parseFields,
} from "@ownside/core/values";

import { readReply } from "../replies.js";

/** How often forms were submitted, by the block that shows the number. */
export type Counts = ReadonlyMap<string, number>;

const patience = 2000;
const nameOf = (value: Value) =>
  isText(value) || isNumber(value) ? String(value) : undefined;

const describe = (company: string, counters: readonly Fields[]) => {
  const query = new URLSearchParams({ company_id: company });
  const forms = new Set<string>();
  for (const { componentId, formId, lookback } of counters) {
    const form = nameOf(formId);
    const block = nameOf(componentId);
    if (form && block) {
      forms.add(form);
      query.append(`timeframe[${form}][${block}]`, nameOf(lookback) ?? "");
    }
  }
  query.append("filter", `any(form_id,${JSON.stringify([...forms])})`);
  return query.toString();
};

/** Read the numbers that engagement counters show. A failure gives none. */
export const readCounts = async (
  signal: AbortSignal,
  company: string,
  reply: Fields
): Promise<Counts> => {
  const counters = listOf(
    fieldsOf(reply.dynamicInfoConfig).engagementCounters
  ).map(fieldsOf);
  if (counters.length === 0) {
    return new Map();
  }
  const controller = new AbortController();
  const cancel = later(signal, patience, () => controller.abort());
  try {
    const response = await fetch(
      `https://fast.a.klaviyo.com/client/form-values-reports?${describe(company, counters)}`,
      {
        headers: { accept: "application/json", revision: "2024-07-15" },
        signal: AbortSignal.any([signal, controller.signal]),
      }
    );
    const body = parseFields(await readReply(response));
    const results = response.ok
      ? listOf(fieldsOf(fieldsOf(body?.data).attributes).results)
      : [];
    return new Map(
      results
        .map(fieldsOf)
        .map(({ groupings, statistics }) => [
          nameOf(fieldsOf(groupings).block_id) ?? "",
          numberOf(fieldsOf(statistics).submits) ?? 0,
        ])
    );
  } catch {
    return new Map();
  } finally {
    cancel();
  }
};
