import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { communityCard, communityPart } from "./kc-community.js";
import { coursePart, embedPart } from "./kc-embed.js";
import { feedbackScreen } from "./kc-feedback.js";
import { groupPart, quickPart } from "./kc-items.js";
import type { SearchField } from "./kc-search-field.js";
import type { Screen, Stage } from "./kc-stage.js";
import { onPress, subtitleOf, titleOf, wordsOf } from "./kc-stage.js";
import { progressOf, taskPart } from "./kc-tasks.js";

interface HomeSearch {
  readonly homeField: SearchField;
}
interface Part {
  node: HTMLElement;
  onShow?: () => void;
  update?: () => void;
}
const textsOf = (value: Value) => textOf(value) ?? "";
/** A part of the home screen that is drawn again when the content changes. */
const redrawn = (draw: () => Node[]): Part => {
  const node = element("section", {});
  const update = () => {
    const parts = draw();
    node.replaceChildren(...parts);
    node.hidden = parts.length === 0;
  };
  update();
  return { node, update };
};
const typeOf = (stage: Stage) => fieldsOf(stage.config.feedback.feedbackType);
const feedbackCard = (stage: Stage) => {
  const { subtitle, title } = typeOf(stage);
  const button = element(
    "button",
    { class: "item", type: "button" },
    element(
      "span",
      { class: "words" },
      element("strong", {}, textsOf(title)),
      subtitle ? element("p", {}, textsOf(subtitle)) : null
    )
  );
  onPress(button, () => stage.push(feedbackScreen(stage)));
  return button;
};
const feedbackFooter = (stage: Stage) => {
  const { link, text } = typeOf(stage);
  const button = element(
    "button",
    { class: "link", type: "button" },
    textsOf(link)
  );
  onPress(button, () => stage.push(feedbackScreen(stage)));
  return element(
    "footer",
    { class: "ends" },
    element("span", {}, textsOf(text)),
    button
  );
};
/** How far a person is, in knowledge centers of the first generation. */
const progressPart = ({ content }: Stage) => {
  const { done, isShare, text, total } = content.progress;
  if (total === 0) {
    return [];
  }
  const count = isShare
    ? `${Math.round((done / total) * 100)}%`
    : `${done}/${total}`;
  return [
    element(
      "div",
      { class: "title" },
      element("span", {}, text),
      element("span", { class: "share" }, count)
    ),
    progressOf(done, total),
  ];
};
const suggestions = (stage: Stage, viewAllText: string) => {
  if (stage.content.recommendations.length === 0) {
    return [
      titleOf("Recommendations"),
      subtitleOf("Setup using editor"),
    ].filter((part) => part !== null);
  }
  return groupPart(
    stage,
    viewAllText,
    "Recommendations",
    () => stage.recommendation
  );
};

const partOf = (
  { id, widgetType }: Fields,
  stage: Stage,
  search: HomeSearch
): Part | undefined => {
  const viewAllText = wordsOf(stage, "viewAllText", "View All");
  switch (widgetType) {
    case "COMMUNITY": {
      return stage.config.isFirst
        ? { node: communityCard(stage) }
        : communityPart(stage, viewAllText);
    }
    case "CONTENT_GROUP": {
      const read = () =>
        stage.content.groups.find(({ widgetId }) => widgetId === id);
      return redrawn(() => groupPart(stage, viewAllText, "", read));
    }
    case "FEEDBACK": {
      return typeOf(stage).view === "CARD"
        ? { node: feedbackCard(stage) }
        : undefined;
    }
    case "PROGRESS": {
      return redrawn(() => progressPart(stage));
    }
    case "QUICK_LINKS": {
      return redrawn(() => quickPart(stage));
    }
    case "RECOMMENDATION": {
      return redrawn(() => suggestions(stage, viewAllText));
    }
    case "SEARCH": {
      return { node: search.homeField.node };
    }
    case "SKILLJAR_COURSE": {
      return { node: coursePart(stage) };
    }
    case "TASK_LIST": {
      return redrawn(() => taskPart(stage, viewAllText));
    }
    default: {
      return undefined;
    }
  }
};
/** The first screen, with the parts in the order of the account. */
export const homeScreen = (stage: Stage, search: HomeSearch): Screen => {
  const { config } = stage;
  const node = element("section", { class: "screen" });
  const first = [
    element(
      "header",
      { class: "hello" },
      element("h1", {}, config.greeting),
      element("h2", {}, config.subtext)
    ),
    embedPart(stage),
  ].filter((part) => part !== null);
  let drawn = "";
  let parts: Part[] = [];
  /** Content can arrive after the panel is on the page. */
  const draw = () => {
    const { widgets } = stage.content;
    drawn = JSON.stringify(widgets);
    parts = widgets
      .map((widget) => partOf(widget, stage, search))
      .filter((part) => part !== undefined);
    const hasFooter =
      typeOf(stage).view === "FOOTER" &&
      widgets.some(({ widgetType }) => widgetType === "FEEDBACK");
    node.replaceChildren(
      element(
        "div",
        { class: "scroll widgets" },
        ...first,
        ...parts.map((part) => part.node)
      ),
      ...(hasFooter ? [feedbackFooter(stage)] : [])
    );
  };
  const onShow = () => {
    for (const part of parts) {
      part.onShow?.();
    }
  };
  draw();
  return {
    kind: "home",
    node,
    onShow,
    update() {
      if (JSON.stringify(stage.content.widgets) === drawn) {
        for (const part of parts) {
          part.update?.();
        }
        return;
      }
      draw();
      if (node.checkVisibility()) {
        onShow();
      }
    },
  };
};
