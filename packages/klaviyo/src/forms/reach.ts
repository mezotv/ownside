import { textOf } from "@ownside/core/values";

import type { Form, View } from "./data.js";
import { showsOnDevice } from "./device.js";
import { blocksOf } from "./stage.js";

const moving = new Set([
  "SMS_PROMOTIONAL_OPT_IN",
  "SUBMIT_BACK_IN_STOCK",
  "SUBMIT_OPT_IN_CODE",
  "SUBMIT_TO_LIST_AND_TRANSITION_VIEW",
  "TRANSITION_VIEW",
]);

const actionsOf = (view: View) =>
  blocksOf(view)
    .filter(showsOnDevice)
    .flatMap(({ action }) => action ?? []);

/** A ticket moves to a step unless it is set to do something else afterwards. */
const isMoving = ({ data, type }: ReturnType<typeof actionsOf>[number]) =>
  moving.has(type) ||
  (type === "CREATE_TICKET" &&
    ["TRANSITION_VIEW", undefined].includes(
      textOf(data.afterSubmit) || undefined
    ));

/** The steps that the buttons can lead to on this device, with the first one. */
export const reachFrom = (form: Form, start: View) => {
  const reached = new Set([start]);
  for (const view of reached) {
    for (const action of actionsOf(view).filter(isMoving)) {
      const target = [...form.views, ...form.outcomes].find(
        ({ id }) => id === action.viewId
      );
      if (target) {
        reached.add(target);
      }
    }
  }
  return reached;
};

/** All steps that a visitor can see on this device. A button can skip to the last one. */
export const reachableViews = (form: Form) => {
  const [first] = form.views;
  const last = form.views.at(-1);
  if (!first || !last) {
    return new Set<View>();
  }
  const reached = reachFrom(form, first);
  if (
    [...reached].some((view) =>
      actionsOf(view).some(({ type }) => type === "SKIP_TO_SUCCESS")
    )
  ) {
    reached.add(last);
  }
  return reached;
};

/** The step that completes the form. Steps that no button leads to do not count. */
export const finalView = (form: Form) => {
  const reached = reachableViews(form);
  const view = form.views[reached.size - 1];
  return view && reached.has(view) ? view : undefined;
};
