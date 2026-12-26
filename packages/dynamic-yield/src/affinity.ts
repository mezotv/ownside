import { later } from "@ownside/core/client";
import { fieldsOf, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readJson } from "./replies.js";
import type { Runtime } from "./runtime.js";
import type { Rule } from "./site.js";

const quiet = 50;
const longestWait = 200;
const largestBatch = 10;
const answerTimeout = 3000;
interface Waiting {
  campaign: string;
  objects: number[];
  resolve: (answer: Fields | undefined) => void;
}
export interface Decision {
  /** The server's choice for an experience that follows the visitor's affinity. */
  answer?: Value;
  rule: Rule;
}
const usesAffinity = ({ smartObject }: Rule) =>
  smartObject.experimentMode === "affinity";

/** Let the server pick experiences that follow what a visitor likes. */
export const createAffinity = (runtime: Runtime) => {
  const { consent, hosts, section, signal, state } = runtime;
  let waiting: Waiting[] = [];
  let since = Date.now();
  let cancel: (() => void) | undefined;

  const flush = async () => {
    cancel?.();
    const batch = waiting;
    waiting = [];
    since = Date.now();
    let answers: Fields[] = [];
    const ends = AbortSignal.any([signal, AbortSignal.timeout(answerTimeout)]);
    try {
      const response = await fetch(`https://${hosts.st}/sv`, {
        body: JSON.stringify({
          dyid: runtime.visitor(),
          internalId: state.internalId,
          sectionId: section,
          tags: Object.fromEntries(
            batch.map(({ campaign, objects }) => [campaign, objects])
          ),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: ends,
      });
      const body = await readJson(response, ends);
      answers = listOf(body).map((item) => fieldsOf(item));
    } catch {
      // Without an answer, the first other rule applies.
    }
    for (const { campaign, resolve } of batch) {
      resolve(answers.find((answer) => Object.keys(answer)[0] === campaign));
    }
  };
  const ask = (campaign: string, objects: number[]) => {
    const { promise, resolve } = Promise.withResolvers<Fields | undefined>();
    waiting.push({ campaign, objects, resolve });
    if (waiting.length >= largestBatch || Date.now() - since >= longestWait) {
      void flush();
    } else {
      cancel?.();
      cancel = later(signal, quiet, () => {
        void flush();
      });
    }
    return promise;
  };

  return {
    /** Choose one of the rules that match a visitor. */
    async decide(
      campaign: string,
      rules: Rule[]
    ): Promise<Decision | undefined> {
      const plain = rules.find((rule) => !usesAffinity(rule));
      const fallback = plain ? { rule: plain } : undefined;
      const end = plain ? rules.indexOf(plain) : rules.length;
      const candidates = rules.slice(0, end);
      if (!candidates.length || consent.isOptedOut()) {
        return fallback;
      }
      const answers = await ask(
        campaign,
        candidates.map(({ smartObject }) => smartObject.id)
      );
      const answer = fieldsOf(answers?.[campaign]);
      const rule = candidates.find(
        ({ smartObject }) => smartObject.id === answer.smartObjectId
      );
      return rule ? { answer, rule } : fallback;
    },
  };
};
export type Affinity = ReturnType<typeof createAffinity>;
