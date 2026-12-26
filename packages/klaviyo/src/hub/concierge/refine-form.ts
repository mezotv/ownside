import { element } from "@ownside/widget/dom";

import type { Hub } from "../context.js";
import { input } from "../pages/kit.js";
import { button } from "../parts.js";
import type { Results } from "./results.js";

const most = 200;

/** A field for words that narrow the results. */
export const buildRefineForm = (
  { say }: Hub,
  { examples }: Results,
  onSubmit: (text: string) => void
) => {
  const [first, second] = examples;
  const text = input({
    "aria-label": say("customerHub.concierge.refineLabel_Wq7Dk"),
    maxlength: most,
    placeholder:
      first && second
        ? say("customerHub.concierge.refinePlaceholderWithExamples_Jr8Td", {
            first,
            second,
          })
        : say("customerHub.concierge.refinePlaceholder_Lc3Yh"),
    type: "text",
  });
  const apply = button(say("customerHub.concierge.refineApply_Tk6Mv"), {
    type: "submit",
  });
  const node = element(
    "form",
    { class: "k-guide-form", role: "search" },
    text,
    apply
  );
  let isResting = true;
  const update = () =>
    apply.toggleAttribute("disabled", isResting || text.value.trim() === "");
  text.addEventListener("input", update);
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    const words = text.value.trim();
    if (words && !isResting) {
      text.value = "";
      update();
      onSubmit(words);
    }
  });
  update();
  return {
    node,
    /** The form rests while the service still answers. */
    rest: (next: boolean) => {
      isResting = next;
      update();
    },
  };
};
