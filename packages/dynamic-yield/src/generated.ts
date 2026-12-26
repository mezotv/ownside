import { later } from "@ownside/core/client";
import { fieldsOf, isNumber, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { decodeFields, decodeText } from "./parameters.js";
import { readJson } from "./replies.js";
import { withinLimit } from "./rules.js";
import type { Runtime } from "./runtime.js";
import type { SmartObject, Variation } from "./site.js";
import { queryValue } from "./urls.js";

const answerTimeout = 10_000;
const batchDelay = 20;
const longestValue = 10_000;
const longestTotal = 50_000;
interface Wanted {
  expVersionId: Value;
  resEvalInputs?: { evalId: string; value: string }[];
  varId: string;
}
interface Waiting {
  resolve: (values: Fields) => void;
  wanted: Wanted;
}

const readPreview = () => {
  const previewId = queryValue("dypPreviewKey");
  const text = decodeText(queryValue("dyVariationId") ?? "[]");
  try {
    const list: Value = text === "random" ? [] : JSON.parse(text);
    return { previewId, variation: String(listOf(list)[0]) };
  } catch {
    return { previewId: undefined, variation: "" };
  }
};
const asText = (value: Value) => {
  if (value === undefined || value === null) {
    return;
  }
  return isText(value) ? value : JSON.stringify(value);
};

/** Fetch variations that Dynamic Yield stores or writes outside the campaign data. */
export const createGenerated = (runtime: Runtime) => {
  const { consent, data, hooks, hosts, section, signal } = runtime;
  let waiting: Waiting[] = [];

  const flush = async () => {
    const batch = waiting;
    waiting = [];
    let answer: Fields = {};
    const { data: items, lng, type } = runtime.context() ?? {};
    const preview = readPreview();
    const ends = AbortSignal.any([signal, AbortSignal.timeout(answerTimeout)]);
    try {
      const response = await fetch(`${hosts.llm ?? ""}/${section}`, {
        body: JSON.stringify({
          context: { page: { data: items, lng, type } },
          previewId: batch.some(
            ({ wanted }) => wanted.varId === preview.variation
          )
            ? preview.previewId || undefined
            : undefined,
          user: { dyid: runtime.visitor() },
          variationIds: batch.map(({ wanted }) => wanted),
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
        signal: ends,
      });
      const body: Value = response.ok ? await readJson(response, ends) : {};
      answer = fieldsOf(fieldsOf(body).variations);
    } catch (error) {
      if (!signal.aborted) {
        hooks.onError?.("generated variation", String(error));
      }
    }
    for (const { resolve, wanted } of batch) {
      resolve(fieldsOf(answer[wanted.varId]));
    }
  };
  const ask = (wanted: Wanted) => {
    const { promise, resolve } = Promise.withResolvers<Fields>();
    if (!waiting.length) {
      later(signal, batchDelay, () => {
        void flush();
      });
    }
    waiting.push({ resolve, wanted });
    return promise;
  };

  /** Values of evaluators that the generated text may depend on. */
  const evaluatorInputs = async (groups: Fields[]) => {
    const used = groups.filter(({ evaluators }) => listOf(evaluators).length);
    const { evaluate } = hooks;
    if (!(evaluate && used.length) || consent.isOptedOut()) {
      return;
    }
    const ids = [
      ...new Set(
        used.flatMap(({ evaluators }) => listOf(evaluators).map(String))
      ),
    ];
    const values = await Promise.all(
      ids.map(async (id) => {
        let text: string | undefined;
        try {
          text = asText(await withinLimit(evaluate({ code: "", id })));
        } catch (error) {
          hooks.onError?.(`evaluator ${id}`, String(error));
        }
        return text;
      })
    );
    let left = longestTotal;
    return ids.flatMap((evalId, index) => {
      const configured = data.sectionConfig?.gen_ai_evaluator_value_max_length;
      const limits = used
        .filter(({ evaluators }) =>
          listOf(evaluators).map(String).includes(evalId)
        )
        .map(({ evaluatorValueMaxLength }) =>
          isNumber(evaluatorValueMaxLength)
            ? evaluatorValueMaxLength
            : configured
        )
        .map((limit) => (isNumber(limit) && limit > 0 ? limit : longestValue));
      const value = values[index];
      if (value === undefined || left <= 0) {
        return [];
      }
      const cut = [...value].slice(0, Math.min(left, ...limits));
      left -= cut.length;
      return [{ evalId, value: cut.join("") }];
    });
  };

  return {
    /** Let Dynamic Yield write the texts of a variation. */
    async fill(object: SmartObject, name: string, variation: Variation) {
      const generated = listOf(variation.genVars);
      if (!generated.length) {
        return variation;
      }
      const resEvalInputs = await evaluatorInputs(
        listOf(variation.genVarGroups ?? variation.genVars).map((item) =>
          fieldsOf(item)
        )
      );
      const wanted: Wanted = {
        expVersionId: data.oexps?.[object.experiment]?.version,
        varId: name,
      };
      if (resEvalInputs) {
        wanted.resEvalInputs = resEvalInputs;
      }
      const values = Object.entries(await ask(wanted)).map(
        ([key, value]) => [key, { value }] as const
      );
      const params = Object.entries(decodeFields(variation.params)).map(
        ([group, fields]) => [
          group,
          { ...fieldsOf(fields), ...Object.fromEntries(values) },
        ]
      );
      return {
        ...variation,
        params: encodeURIComponent(JSON.stringify(Object.fromEntries(params))),
      };
    },
    /** Whether a variation still needs a request before it can show. */
    isLate: (variation?: Variation) =>
      Boolean(variation?.hash || listOf(variation?.genVars).length),
    /** Load a variation that is not part of the campaign data. */
    async load(campaign: string, name: string, variation: Variation) {
      const load = async (attempts: number): Promise<Variation> => {
        try {
          const response = await fetch(
            `${location.protocol}//${hosts.cdn}/variations/${section}/${campaign}/${name}/${String(variation.hash)}.json`,
            { signal }
          );
          if (response.status !== 200) {
            throw new Error(`status ${response.status}`);
          }
          return fieldsOf(await readJson(response, signal));
        } catch (error) {
          if (attempts > 1 && !signal.aborted) {
            return load(attempts - 1);
          }
          hooks.onError?.("variation on demand", String(error));
          return variation;
        }
      };
      return variation.hash ? await load(2) : variation;
    },
  };
};
export type Generated = ReturnType<typeof createGenerated>;
