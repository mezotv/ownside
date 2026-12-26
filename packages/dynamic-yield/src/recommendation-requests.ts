import { later } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import {
  fieldsOf,
  isText,
  listOf,
  parseFields,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Audiences } from "./audiences.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Recommendation, Slot } from "./recommendation-reports.js";
import { withinLimit } from "./rules.js";
import type { Rules } from "./rules.js";
import type { Runtime } from "./runtime.js";

const usualDelay = 50;
const longestDelay = 1000;
const largestBatch = 10;
const shownField = "group_id";

export interface RecommendationOptions extends Fields {
  context?: Value;
  distinct?: boolean;
  exclude?: Fields;
  include?: Fields;
  maxProducts?: number;
  pagination?: Fields;
  realtimeRules?: Value;
  skusOnly?: boolean;
}
interface Waiting {
  data: Fields;
  name: string;
  options: RecommendationOptions;
  reject: (reason: Error) => void;
  resolve: (answer: Recommendation) => void;
}
export const slotsOf = (answer: Recommendation): Slot[] =>
  listOf(answer.slots).map((slot) => {
    const { item, md, strId } = fieldsOf(slot);
    return { item: fieldsOf(item), md, strId };
  });

/** Put the page's own rules at the positions that they ask for. */
const mergeRules = (rules: Fields[], given: Value) => {
  const extra = listOf(isText(given) ? parseValue(given) : given).map((rule) =>
    fieldsOf(rule)
  );
  const places = new Map<number, Fields>();
  let free = 0;
  for (const rule of extra) {
    let place = Number(rule.priority) || free;
    if (rule.priority) {
      while (places.has(place)) {
        place += 1;
      }
    } else {
      free += 1;
    }
    places.set(place, rule);
  }
  let next = 0;
  for (const rule of rules) {
    while (places.has(next)) {
      next += 1;
    }
    places.set(next, rule);
  }
  return [...places]
    .toSorted(([left], [right]) => left - right)
    .map(([, rule]) => rule);
};
const filters = ({ exclude, include }: RecommendationOptions) =>
  Object.entries({ exclude, include }).flatMap(([type, fields]) =>
    Object.entries(fieldsOf(fields)).flatMap(([field, value]): Fields[] =>
      Array.isArray(value) ? [{ field, type, value }] : []
    )
  );

/** Ask Dynamic Yield which products to recommend. */
export const createRecommendationRequests = (
  runtime: Runtime,
  audiences: Audiences,
  rules: Rules,
  lifecycle: Lifecycle,
  metric: (item: Fields) => void
) => {
  const { consent, data, hooks, hosts, hub, section, signal, state } = runtime;
  let waiting: Waiting[][] = [];
  let shown: Recommendation[] = [];
  let busy = false;
  let round = 0;
  let askedAt = 0;
  let cancel: (() => void) | undefined;

  const findWidget = (id: number | string): Fields | undefined => {
    const widgets = fieldsOf(data.rcom?.widgets);
    const found =
      widgets[id] === undefined
        ? Object.entries(widgets).find(
            ([, widget]) => fieldsOf(widget).name === id
          )
        : ([id, widgets[id]] as const);
    return found ? { ...fieldsOf(found[1]), id: found[0] } : undefined;
  };

  /** Fill in the values of evaluators that a rule filters by. */
  const resolveRule = async (rule: Fields): Promise<Fields | undefined> => {
    const query = fieldsOf(fieldsOf(rule.productsFilter).query);
    const plain = {
      id: rule.id,
      isContextAware: rule.isContextAware,
      slots: rule.slots,
      type: rule.type,
    };
    const conditions = listOf(query.conditions).map((item) => fieldsOf(item));
    const usesEvaluator = conditions.some((condition) =>
      listOf(condition.arguments).some((item) => fieldsOf(item).isEvaluator)
    );
    if (!usesEvaluator) {
      return plain;
    }
    const { evaluate } = hooks;
    if (!evaluate) {
      return;
    }
    try {
      const filled = await Promise.all(
        conditions.map(async (condition) => ({
          ...condition,
          arguments: await Promise.all(
            listOf(condition.arguments).map(async (item) => {
              const argument = fieldsOf(item);
              return argument.evaluatorId
                ? {
                    ...argument,
                    value: await withinLimit(
                      evaluate({ code: "", id: String(argument.evaluatorId) })
                    ),
                  }
                : argument;
            })
          ),
        }))
      );
      return { ...plain, query: { ...query, conditions: filled } };
    } catch (error) {
      hooks.onError?.("recommendation evaluator", String(error));
      return undefined;
    }
  };
  const matchRules = async (given: Value) => {
    const now = Date.now();
    const results = await Promise.all(
      listOf(given)
        .map((rule) => fieldsOf(rule))
        .filter(
          ({ valid_from, valid_to }) =>
            Number(valid_from ?? 0) <= now &&
            (valid_to === null || Number(valid_to) >= now)
        )
        .map(async (rule) =>
          (await rules.passes(rule.ruleDisjs)) ? resolveRule(rule) : undefined
        )
    );
    return results.filter((rule) => rule !== undefined);
  };

  const send = async (batch: Waiting[], direct = false) => {
    const [first] = batch;
    const { status, text } = await request({
      body: JSON.stringify({
        audiences: audiences.own().map(Number),
        ctx: first?.options.context ?? runtime.context(),
        data: batch.map(({ data: item }) => item),
        geoLocation: {
          geoCode: state.geoCode,
          geoRegionCode: state.geoRegionCode,
        },
        internalId:
          consent.isOptedOut() && !state.internalId
            ? undefined
            : state.internalId || undefined,
        skusOnly:
          batch.at(-1)?.options.skusOnly || (direct ? undefined : false),
        uid: consent.isOptedOut() ? undefined : runtime.visitor(),
      }),
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      signal,
      url: `https://${hosts.rcom}/v3/recommend/${section}${direct ? "" : `?_=${Date.now()}`}`,
    });
    if (status !== 200) {
      throw new Error(`The recommendation server answered with ${status}.`);
    }
    return listOf(parseFields(text)?.response).map(
      // SAFETY: Members are read as untyped values and checked where it matters.
      (item): Recommendation => fieldsOf(item) as Recommendation
    );
  };
  /** Report how long an answer took since the latest question. */
  const reportTime = () =>
    metric({
      isPerBrowser: true,
      isPerSection: true,
      timeInMS: Math.round(performance.now() - askedAt),
      type: "rcom",
    });
  const settle = (batch: Waiting[], answers: Recommendation[]) => {
    for (const [index, item] of batch.entries()) {
      const answer = answers[index];
      if (answer) {
        reportTime();
      }
      if (!answer || answer.errorMessage) {
        item.reject(new Error(String(answer?.errorMessage ?? "No answer")));
      } else {
        shown.push(answer);
        item.resolve(answer);
      }
    }
  };
  const flush = async () => {
    const batch = busy ? undefined : waiting.shift();
    if (!batch) {
      return;
    }
    batch.sort((left, right) => {
      const [first, second] = [left, right].map(({ name }) =>
        name.toLowerCase()
      );
      return (first ?? "").localeCompare(second ?? "");
    });
    const known = [
      ...new Set(
        shown.flatMap((answer) =>
          slotsOf(answer).map(({ item }) => item[shownField])
        )
      ),
    ].filter((value) => value !== undefined && value !== null);
    for (const { data: item } of batch) {
      const filtering = listOf(item.filtering).map((filter) =>
        fieldsOf(filter)
      );
      const own = filtering.find(
        ({ field, type }) => field === shownField && type === "exclude"
      );
      item.filtering = own
        ? filtering.map((filter) =>
            filter === own
              ? { ...own, value: [...listOf(own.value), ...known] }
              : filter
          )
        : [...filtering, { field: shownField, type: "exclude", value: known }];
    }
    busy = true;
    const current = round;
    try {
      settle(batch, await send(batch));
    } catch (error) {
      for (const { reject } of batch) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
    if (current === round) {
      busy = false;
      void flush();
    }
  };
  const delay = () => {
    const feature = data.sectionFeatures?.RCOM_DEDUP_BATCH_DEBOUNCE_TIMEOUT;
    const value = Number(feature?.value);
    return feature?.enabled &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= longestDelay
      ? value
      : usualDelay;
  };
  const sendOne = async (item: Omit<Waiting, "reject" | "resolve">) => {
    const { reject, resolve } = Promise.withResolvers<Recommendation>();
    const [answer] = await send([{ ...item, reject, resolve }], true);
    if (answer) {
      reportTime();
    }
    return answer ?? { slots: [] };
  };
  const enqueue = (item: Omit<Waiting, "reject" | "resolve">) => {
    const { promise, reject, resolve } =
      Promise.withResolvers<Recommendation>();
    const last = waiting.at(-1);
    if (last && last.length < largestBatch) {
      last.push({ ...item, reject, resolve });
    } else {
      waiting.push([{ ...item, reject, resolve }]);
    }
    cancel?.();
    cancel = later(signal, delay(), () => {
      void flush();
    });
    return promise;
  };

  return {
    findWidget,
    async load(
      widget: Fields,
      options: RecommendationOptions,
      { direct = false } = {}
    ): Promise<Recommendation> {
      const context = options.context ?? { ...runtime.context() };
      const matched = await matchRules(widget.rules);
      const { page, pageSize } = options.pagination ?? {};
      const item: Fields = {
        fId: widget.feedId,
        filtering: filters(options),
        maxProducts: options.maxProducts || widget.numOfItems,
        rules: options.realtimeRules
          ? mergeRules(matched, options.realtimeRules)
          : matched,
        wId: widget.id,
      };
      if (options.pagination) {
        item.page = page;
        item.page_size = pageSize;
      }
      if (!widget.ignoreHooks) {
        lifecycle.guard("beforeRcomRequest", () =>
          hooks.beforeRcomRequest?.(
            String(widget.id),
            listOf(item.rules).map((rule) => fieldsOf(rule)),
            context
          )
        );
      }
      const work = {
        data: item,
        name: String(widget.name ?? ""),
        options: { ...options, context },
      };
      askedAt = performance.now();
      const answer = direct ? await sendOne(work) : await enqueue(work);
      if (!widget.ignoreHooks) {
        lifecycle.guard("afterRcomResponse", () =>
          hooks.afterRcomResponse?.({
            fallback: answer.fallback,
            slots: answer.slots,
            strategy: answer.name,
            success: true,
            widgetId: answer.wId,
          })
        );
      }
      return answer;
    },
    start() {
      hub.on("spa_start", () => {
        round += 1;
        waiting = [];
        shown = [];
        busy = false;
      });
    },
  };
};
export type RecommendationRequests = ReturnType<
  typeof createRecommendationRequests
>;
