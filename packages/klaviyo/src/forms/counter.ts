import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { BlockContext } from "./context.js";
import type { Block } from "./data.js";
import { paintRich, renderRich } from "./rich.js";
import { paintText } from "./theme.js";

const token = /\{\{(?:\s|&nbsp;)*form_submit_count(?:\s|&nbsp;)*\}\}/u;

/** Say how many visitors signed up, once they are enough. */
export const buildCounter = (
  { data, id, styling }: Block,
  { count, personalize, theme }: BlockContext
) => {
  const total = count(id);
  const threshold = numberOf(data.minThreshold) ?? 0;
  if (threshold > 0 && total < threshold) {
    return;
  }
  const node = element("div", {
    class: `rich ${textOf(data.classname) || "klaviyo-engagementcounter"}`,
  });
  paintRich(node, theme);
  paintText(node, styling.textStyles);
  const html = textOf(fieldsOf(data.content).html) ?? "";
  node.append(
    renderRich(personalize(html.replace(token, () => String(total))), theme)
  );
  return node;
};
