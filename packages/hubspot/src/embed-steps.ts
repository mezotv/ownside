import { partsWithin } from "./embed-parts.js";
import type { EmbedForm, Part } from "./embed-parts.js";
import { decidingRule } from "./embed-rules.js";

interface OrderedStep {
  id: string;
  /** Rules that lead from this step to another, or that leave out steps. */
  rules: readonly string[];
}
const stepKinds = new Set(["omitStep", "showStep"]);
const readSteps = ({ rules, steps }: EmbedForm): OrderedStep[] =>
  steps.map((step: Part) => ({
    id: step.id,
    rules: [
      ...partsWithin(step)
        .filter(({ kind }) => kind === "nextButton")
        .flatMap(({ controlledBy }) => controlledBy),
      ...rules
        .filter(
          (rule) => stepKinds.has(rule.kind) && rule.steps.includes(step.id)
        )
        .map(({ id }) => id),
    ],
  }));

/** The way through the steps of a form, which follows from the answers. */
export const createSteps = (form: EmbedForm) => {
  const all = readSteps(form);
  const jumps = form.rules.filter(({ kind }) => kind === "skipToStep");
  const choices = form.rules.filter(({ kind }) => stepKinds.has(kind));
  let current = all[0]?.id ?? "";
  let skipped = new Set<string>();
  let omitted = new Set<string>();
  const tried = new Set<string>();

  const findSkipped = (met: ReadonlySet<string>) => {
    const found = new Set<string>();
    let target = "";
    for (const { id, rules } of all) {
      if (target && target !== id) {
        found.add(id);
      } else {
        const rule = decidingRule(rules, jumps, met);
        target = rule && met.has(rule.id) ? rule.target : "";
      }
    }
    return found;
  };
  const findOmitted = (met: ReadonlySet<string>) =>
    new Set(
      all.flatMap(({ id, rules }) => {
        const rule = decidingRule(rules, choices, met);
        if (!rule) {
          return [];
        }
        const isMet = met.has(rule.id);
        if (rule.kind === "omitStep") {
          return isMet ? rule.steps : [];
        }
        return isMet ? [] : [id];
      })
    );
  const open = () =>
    all
      .map(({ id }) => id)
      .filter((id) => !skipped.has(id) && !omitted.has(id));
  return {
    get current() {
      return current;
    },
    follow(met: ReadonlySet<string>) {
      skipped = findSkipped(met);
      omitted = findOmitted(met);
      return { omitted, skipped };
    },
    go(id: string) {
      current = id;
    },
    has: (id: string) => all.some((step) => step.id === id),
    isAlone: all.length <= 1,
    get last() {
      return open().at(-1);
    },
    get next() {
      const steps = open();
      return steps[steps.indexOf(current) + 1];
    },
    get position() {
      const steps = open();
      return { index: steps.indexOf(current), total: steps.length };
    },
    get previous() {
      const steps = open();
      return steps[Math.max(0, steps.indexOf(current) - 1)];
    },
    /** The visitor wants to leave the current step. */
    tryToLeave() {
      tried.add(current);
    },
    wasTried: (id: string) => tried.has(id),
  };
};
export type EmbedSteps = ReturnType<typeof createSteps>;
