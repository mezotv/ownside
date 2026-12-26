import type { Fields } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";

import { isKnownAction } from "./actions.js";
import { isKnownBlock } from "./blocks.js";
import { formTypes, idOf } from "./data.js";
import type { Form } from "./data.js";
import type { RuleSet } from "./rule-sets.js";
import { isKnownRule } from "./rules.js";
import { blocksOf } from "./stage.js";

/** A part of a form that this package cannot show or run. */
export interface Unsupported {
  formId: string;
  /**
   * A type hides the whole form. A rule does not hold the form back. A block or
   * action is missing in the form.
   */
  kind: "action" | "block" | "rule" | "type";
  /** Klaviyo's name for the part. */
  name: string;
}
export type UnsupportedHook = (problem: Unsupported) => void;

const warn: UnsupportedHook = ({ formId, kind, name }) => {
  console.warn(
    `Klaviyo form ${formId} uses the ${kind} ${name}, which @ownside/klaviyo does not support.`
  );
};

const inspect = (form: Form, sets: readonly RuleSet[]) => {
  const { id: formId, outcomes, views } = form;
  const blocks = [...views, ...outcomes].flatMap(blocksOf);
  const rules = sets.flatMap((set) =>
    set.form === form ? [...set.rules, ...set.refused] : []
  );
  const names = {
    action: blocks
      .map(({ action }) => action?.type)
      .filter(isPresent)
      .filter((name) => !isKnownAction(name)),
    block: blocks
      .filter((block) => !isKnownBlock(block))
      .map(({ type }) => type),
    rule: rules.map(([name]) => name).filter((name) => !isKnownRule(name)),
  };
  return (["rule", "block", "action"] as const).flatMap((kind) =>
    [...new Set(names[kind])].map((name) => ({ formId, kind, name }))
  );
};

const inspectTypes = (reply: Fields) =>
  listOf(reply.fullForms)
    .map(fieldsOf)
    .flatMap(({ formId, liveFormVersions }) =>
      listOf(liveFormVersions)
        .map((version) => textOf(fieldsOf(version).formType) ?? "")
        .filter((name) => !formTypes.some((type) => type === name))
        .map((name) => ({ formId: idOf(formId), kind: "type" as const, name }))
    );

/** Say which parts of the published forms stay away, so that nobody has to guess. */
export const reportUnsupported = (
  reply: Fields,
  forms: readonly Form[],
  sets: readonly RuleSet[],
  hook: UnsupportedHook = warn
) => {
  for (const problem of [
    ...inspectTypes(reply),
    ...forms.flatMap((form) => inspect(form, sets)),
  ]) {
    hook(problem);
  }
};
