import { pause, quietly } from "@ownside/core/async";
import { fieldsOf, isFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isUuid } from "./form-ids.js";
import { findEmail, parseEmail } from "./names.js";
import type { EmailField } from "./names.js";

/** What identifies the form that an answer belongs to. */
export interface FormKey {
  action?: string | undefined;
  className?: string | undefined;
  id?: string | undefined;
  instance?: string | undefined;
  kind: string;
  method?: string | undefined;
  name?: string | undefined;
  pixelFormId?: string | undefined;
}
const keysOf = (form: FormKey) => {
  const id = form.id?.trim();
  const keys = [
    id || form.name ? `form:${id || form.name}` : "",
    id && isUuid(id) ? `pixel:${id.toLowerCase()}` : "",
    form.pixelFormId ? `pixel:${form.pixelFormId.toLowerCase()}` : "",
  ].filter(Boolean);
  const { action, className, instance, kind, method } = form;
  const parts = [location.pathname, kind, action, className, method, instance];
  return keys.length > 0
    ? [...new Set(keys)]
    : [["path", ...parts.map((part) => part ?? "")].join("|")];
};

interface Entry {
  answer: Fields;
  field: EmailField | undefined;
  keys: string[];
}
const answers = () => {
  const entries = new Map<string, Entry>();
  const remove = (entry: Entry) => {
    for (const key of entry.keys) {
      if (entries.get(key) === entry) {
        entries.delete(key);
      }
    }
  };
  /** An answer about one address does not fit another. */
  const isFor = ({ answer, field }: Entry, responses: Fields) => {
    const email = textOf(answer.email);
    return !email || parseEmail(email) === findEmail(responses, field);
  };
  return {
    clear() {
      entries.clear();
    },
    keep(keys: string[], answer: Fields, field: EmailField | undefined) {
      const entry: Entry = { answer, field, keys: [] };
      for (const key of keys) {
        const known = entries.get(key);
        if (!known?.answer.triggered || answer.triggered) {
          if (known) {
            remove(known);
          }
          entries.set(key, entry);
          entry.keys.push(key);
        }
      }
    },
    take(keys: string[], responses: Fields) {
      const found = new Set<Entry>();
      for (const key of keys) {
        const entry = entries.get(key);
        if (entry) {
          found.add(entry);
        }
      }
      const fitting = [...found].filter((entry) => isFor(entry, responses));
      for (const entry of found) {
        remove(entry);
      }
      const best = fitting.find(({ answer }) => answer.triggered) ?? fitting[0];
      return best?.answer;
    },
  };
};

/**
 * Default looks a visitor up while they fill in a form. Its answers go along with
 * the submission.
 */
export const warmups = (signal: AbortSignal) => {
  const enriched = answers();
  const matched = answers();
  const active = new Map<string, Promise<void>>();
  let generation = 0;

  const take = (form: FormKey, responses: Fields): Fields => {
    const keys = keysOf(form);
    return {
      crmPrematch: matched.take(keys, responses),
      preEnrichment: enriched.take(keys, responses),
    };
  };
  return {
    /** Keep the answer to a request about a field. */
    async follow(
      form: FormKey,
      field: EmailField | undefined,
      request: Promise<Value>
    ) {
      const keys = keysOf(form);
      const started = generation;
      const receive = async () => {
        const { crmPrematch, preEnrichment } = fieldsOf(await request);
        if (started !== generation) {
          return;
        }
        if (isFields(preEnrichment)) {
          enriched.keep(keys, preEnrichment, field);
        }
        if (isFields(crmPrematch)) {
          matched.keep(keys, crmPrematch, field);
        }
      };
      const work = receive();
      for (const key of keys) {
        active.set(key, work);
      }
      await quietly(work);
      for (const key of keys) {
        if (active.get(key) === work) {
          active.delete(key);
        }
      }
    },
    /** Drop answers, and ignore those that are on their way. */
    forget() {
      generation += 1;
      enriched.clear();
      matched.clear();
      active.clear();
    },
    take,
    /** Wait a moment for answers that are on their way. */
    async wait(form: FormKey, responses: Fields, limit: number) {
      const running = keysOf(form)
        .map((key) => active.get(key))
        .filter((work) => work !== undefined);
      if (running.length > 0) {
        const done = new AbortController();
        await quietly(
          Promise.race([
            Promise.all(running),
            pause(AbortSignal.any([signal, done.signal]), limit),
          ])
        );
        done.abort();
      }
      return take(form, responses);
    },
  };
};
export type Warmups = ReturnType<typeof warmups>;
