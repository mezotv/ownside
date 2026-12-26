import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { inOrder } from "./field-order.js";
import type { Guide, Step } from "./guide-types.js";
import { hour } from "./numbers.js";

const storageName = "pendo_survey_answers";
const lifetime = 12 * hour;
const isRecent = (time: number | undefined) =>
  Boolean(time) && Date.now() - Number(time) <= lifetime;

export interface KnownStep {
  answers: Record<string, string[]>;
  /** The step that led here. */
  from?: string | undefined;
  /** The visitor saw the step and left it. */
  visited: boolean;
}
/** Keep the answers of the visitor in this tab while they go back and forth. */
export const createAnswerMemory = ({
  config,
  consent,
  identity,
  tabStore,
}: Context) => {
  let memory: Fields = {};
  const isAllowed = () =>
    !config.flag("disableCookies") && consent.allowsIdentity();
  const load = (): Fields => {
    if (isAllowed()) {
      return fieldsOf(parseValue(tabStore.read(storageName)));
    }
    tabStore.remove(storageName);
    return memory;
  };
  const save = (all: Fields) => {
    if (isAllowed()) {
      tabStore.write(storageName, JSON.stringify(all));
    } else {
      memory = all;
    }
  };
  const visitor = () => identity.visitor() || "unknown";
  const find = ({ guide, id }: Step) => {
    const known = fieldsOf(fieldsOf(fieldsOf(load()[visitor()])[guide.id])[id]);
    return isRecent(numberOf(known.at)) ? known : undefined;
  };
  const read = (step: Step): KnownStep | undefined => {
    const known = find(step);
    return (
      known && {
        answers: Object.fromEntries(
          Object.entries(fieldsOf(known.answers)).map(([poll, values]) => [
            poll,
            listOf(values).filter((value) => isText(value)),
          ])
        ),
        from: textOf(known.from),
        visited: Boolean(known.visited),
      }
    );
  };
  const write = (step: Step, change: Partial<KnownStep>) => {
    const all = load();
    const known = read(step);
    const { answers, from, visited } = {
      answers: known?.answers ?? {},
      from: known?.from,
      visited: known?.visited ?? false,
      ...change,
    };
    const guides = fieldsOf(all[visitor()]);
    save({
      ...all,
      [visitor()]: {
        ...guides,
        [step.guide.id]: {
          ...fieldsOf(guides[step.guide.id]),
          [step.id]: inOrder("at visited answers from", {
            answers,
            at: Date.now(),
            from,
            visited: Number(visited),
          }),
        },
      },
    });
  };
  return {
    forget(guide: Guide) {
      const all = load();
      const { [guide.id]: known, ...others } = fieldsOf(all[visitor()]);
      if (known) {
        save({ ...all, [visitor()]: others });
      }
    },
    read,
    /** The visitor answered the step before, or at least saw it. */
    wasHere(step: Step) {
      const known = read(step);
      return (
        known !== undefined &&
        (known.visited || Object.keys(known.answers).length > 0)
      );
    },
    write,
  };
};
export type AnswerMemory = ReturnType<typeof createAnswerMemory>;
