import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { findNode } from "./guide-model.js";
import type { ListedNode, NodeTemplate } from "./guide-nodes.js";
import { countSeenSteps, countSteps, isGuideComplete } from "./guide-timing.js";
import type { Guide, Step } from "./guide-types.js";
import { leadingInteger } from "./lengths.js";
import { announcementDot, countNode } from "./notification-nodes.js";
import { at, fieldsAt, textAt } from "./paths.js";

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const styled = new Set(
  "p h1 h2 h3 h4 h5 h6 span div li ul ol strong em b i small label".split(" ")
);
const placeholder = /<%=\s*(?<name>[\w$]+)\s*%>/gu;
const fill = (text: string, values: Fields) =>
  text.replaceAll(placeholder, (match, name: string) => {
    const value = values[name];
    return value === undefined || value === null ? match : String(value);
  });
const propertiesOf = (node: Fields): Fields => {
  if (!isFields(node.props)) {
    node.props = {};
  }
  return fieldsOf(node.props);
};
const styleOf = (node: Fields): Fields => {
  const properties = propertiesOf(node);
  if (!isFields(properties.style)) {
    properties.style = {};
  }
  return fieldsOf(properties.style);
};
const nodesOf = (node: Fields) =>
  listOf(node.children).map((child) => fieldsOf(child));
const idOf = (node: Fields) => textAt(node, "props.id") ?? "";
/** Write the values into a copy of a node, and give its elements an ID of their own. */
const complete = (node: Fields, values: Fields, index?: number, own = "") => {
  if (isText(node.content) && node.content) {
    node.content = fill(node.content, values);
  }
  const properties = propertiesOf(node);
  if (properties["aria-label"]) {
    properties["aria-label"] = values.ariaLabel
      ? fill(String(properties["aria-label"]), values)
      : "";
  }
  if (properties.id && index !== undefined && properties.id !== own) {
    properties.id = `${String(properties.id)}-${index}`;
  }
  for (const child of nodesOf(node)) {
    complete(child, values, index, own);
  }
  return node;
};
/** Copy a node for one item of a list. */
const itemOf = (node: Fields, index: number) => {
  const item = structuredClone(node);
  delete item.templateChildren;
  const id = `${idOf(item)}-${index}`;
  propertiesOf(item).id = id;
  return { id, item };
};
const press = (item: Fields, action: string, parameters: Fields) => {
  item.actions = [
    ...listOf(item.actions),
    {
      action,
      destination: "EventRouter",
      eventType: "click",
      parameters: Object.entries(parameters).map(([name, value]) => ({
        name,
        type: "string",
        value,
      })),
      source: idOf(item),
      uiMetadata: {},
    },
  ];
};
const launch = (item: Fields, guide: Guide) =>
  press(item, "showGuide", { guideId: guide.id, reason: "launcher" });
const itemsOf = (node: Fields) =>
  listOf(node.templateChildren).map((child) => fieldsOf(child));
const dateOf = (guide: Guide | undefined) => {
  const given = at(guide?.attributes, `dates.${guide?.language ?? ""}`);
  if (given) {
    return String(given);
  }
  const time =
    numberOf(guide?.data.currentFirstEligibleToBeSeenAt) ||
    numberOf(guide?.data.showsAfter) ||
    numberOf(guide?.data.publishedAt);
  const date = time ? new Date(time) : new Date();
  return `${months[date.getMonth()] ?? ""} ${date.getDate()}, ${date.getFullYear()}`;
};
/** Announcements were written for a light page. The account can set dark colors. */
const recolor = (node: Fields, colors: Fields) => {
  const style = styleOf(node);
  if (idOf(node).includes("pendo-guide-container")) {
    if (colors.guideBackground) {
      style["background-color"] = colors.guideBackground;
    }
    if (colors.borderColor) {
      style["border-color"] = colors.borderColor;
    }
  }
  if (node.type === "a" && colors.linkColor) {
    style.color = colors.linkColor;
  }
  const hasText = isText(node.content) && node.content.trim() !== "";
  if (
    node.type !== "a" &&
    colors.textColor &&
    (styled.has(String(node.type)) || hasText)
  ) {
    style.color = colors.textColor;
  }
  for (const child of nodesOf(node)) {
    recolor(child, colors);
  }
};

/** What the lists of a resource center know about its modules and guides. */
export interface ListSource {
  /** Whether a visitor saw an announcement. */
  hasSeen: (guide: Guide) => boolean;
  hasContent: (module: Guide) => boolean;
  home: () => Guide | undefined;
  /** Colors of the counts, when the account shows them. */
  look: () => Fields | undefined;
  /** A guide that can show now. Reports guides that a control group holds back. */
  offer: (id: string | undefined) => Guide | undefined;
  unseen: (name: string) => number;
}
const moduleItems = (node: Fields, source: ListSource): ListedNode[] =>
  itemsOf(node).flatMap((given, index) => {
    const module = source.offer(textOf(given.id));
    if (!module || !source.hasContent(module)) {
      return [];
    }
    const { id, item } = itemOf(node, index);
    const properties = propertiesOf(item);
    properties["data-pendo-module-guide-id"] = module.id;
    const direction = properties["data-localization-direction"];
    press(item, "renderResourceCenterModule", {
      guideId: module.id,
      ...(direction ? { transitionDirection: direction } : undefined),
    });
    const center = fieldsAt(module.attributes, "resourceCenter");
    const counted =
      center.integrationName === "chat"
        ? "chat"
        : center.moduleId === "AnnouncementsModule" && module.id;
    const look = source.look();
    if (counted && look) {
      properties["data-pendo-notification-id"] = counted;
      const row = findNode(item, (child) => idOf(child).includes("pendo-row"));
      const text = row
        ? nodesOf(row).find((child) => idOf(child).includes("pendo-text"))
        : undefined;
      const width = leadingInteger(textAt(text, "props.style.width") ?? "");
      if (row && text && width) {
        const style = styleOf(text);
        const isReversed = propertiesOf(text).dir === "rtl";
        if (style.width !== "100%") {
          style.width = `${width - 40}px`;
        }
        style[isReversed ? "padding-left" : "padding-right"] = "40px";
        style["box-sizing"] = "content-box";
        row.children = nodesOf(row).flatMap((child) =>
          child === text
            ? [child, countNode(look, source.unseen(counted), isReversed)]
            : [child]
        );
      }
    }
    complete(item, given, index, id);
    const label = findNode(item, (child) =>
      String(at(child, "props.class") ?? "").includes(
        "_pendo-resource-center-module-list-item-text-container"
      )
    );
    const caret = findNode(item, (child) =>
      idOf(child).includes("pendo-right-caret")
    );
    const count = findNode(item, (child) =>
      idOf(child).includes(`pendo-home-view-bubble-${index}`)
    );
    if (label) {
      propertiesOf(label)["aria-hidden"] = true;
      if (caret) {
        propertiesOf(caret)["aria-labelledby"] = [label, count]
          .flatMap((child) => (child ? [idOf(child)] : []))
          .join(" ");
      }
    }
    return [{ node: item }];
  });
const guideItems = (node: Fields, source: ListSource): ListedNode[] =>
  itemsOf(node).flatMap((given, index) => {
    const guide = source.offer(textOf(given.id));
    if (!guide) {
      return [];
    }
    const { id, item } = itemOf(node, index);
    if (given.keywords) {
      propertiesOf(item)["data-_pendo-text-list-item-1"] = given.keywords;
    }
    launch(item, guide);
    return [{ node: complete(item, given, index, id) }];
  });
const taskItems = (node: Fields, source: ListSource): ListedNode[] =>
  itemsOf(node).flatMap((given, index) => {
    const guide = source.offer(textOf(given.id));
    if (!guide) {
      return [];
    }
    const { id, item } = itemOf(node, index);
    const properties = propertiesOf(item);
    properties["data-pendo-show-guide-id"] = guide.id;
    properties.class = `${String(properties.class)} pendo-task-list-item`;
    launch(item, guide);
    const totalSteps = countSteps(guide);
    const currentStep = isGuideComplete(guide)
      ? totalSteps
      : countSeenSteps(guide);
    const circle = findNode(item, (child) => Boolean(child.svgWidgetId));
    if (circle) {
      const attributes = fieldsOf(circle.svgAttributes);
      circle.svgAttributes = {
        ...attributes,
        fillCircle: {
          ...fieldsOf(attributes.fillCircle),
          percentComplete: Math.trunc((currentStep / totalSteps) * 100),
        },
      };
    }
    const stepProgress =
      "subtitle" in given
        ? fill(String(given.subtitle), { currentStep, totalSteps })
        : `Step ${currentStep} of ${totalSteps}`;
    return [{ node: complete(item, { ...given, stepProgress }, index, id) }];
  });
const progressBar = (
  node: Fields,
  step: Step,
  source: ListSource
): ListedNode[] => {
  const children = Array.isArray(node.templateChildren)
    ? itemsOf(node).map(({ id }) => id)
    : listOf(at(step.guide.attributes, "resourceCenter.children"));
  let total = 0;
  let seen = 0;
  for (const id of children) {
    const guide = source.offer(textOf(id));
    if (guide) {
      const steps = countSteps(guide);
      total += steps;
      seen += isGuideComplete(guide) ? steps : countSeenSteps(guide);
    }
  }
  const percent = `${total === 0 ? 0 : Math.trunc((seen / total) * 100)}%`;
  const item = complete(structuredClone(node), {
    totalPercentComplete: percent,
  });
  const bar = findNode(item, (child) =>
    idOf(child).includes("pendo-progress-bar-fill")
  );
  if (bar) {
    styleOf(bar).width = percent;
  }
  return [{ node: item }];
};
const listed =
  /#(?<name>(?:pendo-a11y-list-item-button-block|pendo-link-|pendo-right-caret-|pendo-row-|pendo-text-)[^:]*)/u;
/** Items of a list get an ID with a number, so rules for them match its start. */
export const withItemSelectors = (content: Fields): Fields => {
  const node = { ...content };
  if (Array.isArray(node.css)) {
    node.css = node.css
      .map((rule) => fieldsOf(rule))
      .map((rule) => ({
        ...rule,
        selector: String(rule.selector).replace(listed, "[id^='$<name>']"),
      }));
  }
  if (Array.isArray(node.children)) {
    node.children = nodesOf(node).map((child) => withItemSelectors(child));
  }
  return node;
};
/** A task list shows its tasks, or a text when no task can show. */
const taskList = (node: Fields, source: ListSource): ListedNode[] => {
  const tasks = itemsOf(node).filter((given) => source.offer(textOf(given.id)));
  const passOn = (parent: Fields) => {
    for (const child of nodesOf(parent)) {
      if (child.templateName) {
        child.templateChildren = node.templateChildren;
      }
      passOn(child);
    }
  };
  const list = structuredClone(node);
  list.children = nodesOf(list).filter(({ templateName }) =>
    tasks.length > 0
      ? templateName !== "pendo_task_list_fallback_text"
      : templateName !== "pendo_task_list_item" &&
        templateName !== "pendo_task_list_progress_bar"
  );
  if (tasks.length > 0) {
    passOn(list);
  }
  return [{ node: withItemSelectors(list) }];
};
const announcementItems = (
  node: Fields,
  step: Step,
  source: ListSource
): ListedNode[] => {
  const guides = listOf(at(step.guide.attributes, "resourceCenter.children"))
    .map((id) => source.offer(textOf(id)))
    .filter((guide) => guide !== undefined);
  if (guides.some((guide) => !guide.steps[0]?.content)) {
    return [];
  }
  const isReversed = at(node, "props.data-localization-direction") === "rtl";
  const look = source.look();
  const colors = fieldsAt(step.guide.attributes, "darkModeColorOverrides");
  return guides.flatMap((guide, index) => {
    const [own] = guide.steps;
    if (!own?.content) {
      return [];
    }
    const { item } = itemOf(node, index);
    delete item.templateName;
    const properties = propertiesOf(item);
    properties["data-pendo-announcement-guide-id"] = guide.id;
    properties["data-pendo-announcement-send-seen-event"] = true;
    const content = structuredClone(own.content);
    own.isDark = step.isDark;
    if (step.isDark && colors.enabled) {
      recolor(content, colors);
    }
    const container = findNode(
      content,
      (child) => idOf(child) === "pendo-guide-container"
    );
    item.children = [content];
    if (look && !source.hasSeen(guide)) {
      const top =
        leadingInteger(textAt(item, "props.style.padding-top") ?? "") +
        leadingInteger(textAt(container, "props.style.padding-top") ?? "") +
        5;
      properties.class = `${String(properties.class)} pendo-unseen-announcement`;
      item.children = [announcementDot(look, isReversed, top), content];
    }
    if (container) {
      propertiesOf(container).id = `pendo-guide-container-${own.id}`;
    }
    return [{ node: item, step: own }];
  });
};
/** Turn the nodes that stand for lists into the items of those lists. */
export const createTemplates =
  (source: ListSource): NodeTemplate =>
  (node, step) => {
    switch (node.templateName) {
      case "pendo_resource_center_module_list_item": {
        return moduleItems(node, source);
      }
      case "pendo_resource_center_guide_list_item": {
        return guideItems(node, source);
      }
      case "pendo_task_list": {
        return taskList(node, source);
      }
      case "pendo_resource_center_onboarding_item":
      case "pendo_task_list_item": {
        return taskItems(node, source);
      }
      case "pendo_resource_center_onboarding_progress_bar":
      case "pendo_task_list_progress_bar": {
        return progressBar(node, step, source);
      }
      case "pendo_task_list_fallback_text": {
        return [{ node }];
      }
      case "pendo_resource_center_announcement_item": {
        return announcementItems(node, step, source);
      }
      case "pendo_guide_data_text_block": {
        const values: Fields = { showsAfter: dateOf(step.guide) };
        return [{ node: complete(structuredClone(node), values) }];
      }
      default: {
        return [];
      }
    }
  };
/** Undo the mirrored sides of a center that keeps to the side its author chose. */
export const withoutMirror = (content: Fields, ignores: Value): Fields => {
  const node = content;
  const properties = fieldsOf(node.props);
  const style = fieldsOf(properties.style);
  return ignores &&
    properties["data-localization-direction"] === "rtl" &&
    style.left &&
    style.right
    ? {
        ...node,
        props: {
          ...properties,
          style: { ...style, left: style.right, right: style.left },
        },
      }
    : node;
};
