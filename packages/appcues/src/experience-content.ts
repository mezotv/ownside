import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ActionData, StepData } from "./experience-types.js";

const propsOf = (entry: Value) => fieldsOf(fieldsOf(entry).props);
const idOf = (entry: Value) => String(propsOf(entry).id ?? "");
const childrenOf = (entry: Value) => listOf(propsOf(entry).children);
const withProps = (entry: Fields, props: Fields): Fields => ({
  ...entry,
  props: { ...fieldsOf(entry.props), ...props },
});
const mapChildren = (entry: Fields, change: (child: Fields) => Value): Fields =>
  Array.isArray(propsOf(entry).children)
    ? withProps(entry, {
        children: childrenOf(entry).map((child) =>
          isFields(child) ? change(child) : child
        ),
      })
    : entry;

const isOption = (entry: Value) => idOf(entry).startsWith("option-");
const isOther = (entry: Value) => {
  const mark = propsOf(entry)["data-appcues-survey-other"];
  return mark !== undefined && mark !== false;
};
const shuffled = (items: string[]) => {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    const [here = "", there = ""] = [result[index], result[other]];
    result[index] = there;
    result[other] = here;
  }
  return result;
};
/** The random order of survey options, kept while the experience runs. */
export type Orders = Map<string, string[]>;
const shuffleOptions = (entry: Fields, stepId: string, orders: Orders) => {
  const marked = new Map<string, Fields>();
  const children = childrenOf(entry).map((child) =>
    isFields(child) ? child : undefined
  );
  let position = 0;
  const numbered = children.map((child) => {
    if (!child || !isOption(child)) {
      return child;
    }
    const mark = String(position);
    position += 1;
    return mapChildren(child, (control) =>
      ["checkbox", "radio"].includes(String(propsOf(control).type)) &&
      propsOf(control).is === "input"
        ? withProps(control, { "data-appcues-survey-index": mark })
        : control
    );
  });
  const movable = numbered.filter(
    (child) => child && isOption(child) && !isOther(child) && child.nodeId
  );
  for (const child of movable) {
    if (child) {
      marked.set(String(child.nodeId), child);
    }
  }
  const ids = [...marked.keys()];
  if (ids.length !== movable.length) {
    return withProps(entry, { children: numbered });
  }
  const key = `${stepId}:${String(entry.nodeId)}`;
  const known = orders.get(key)?.filter((id) => ids.includes(id));
  const order = known
    ? [...known, ...ids.filter((id) => !known.includes(id))]
    : shuffled(ids);
  orders.set(key, order);
  const next = order.values();
  return withProps(entry, {
    children: numbered.map((child) =>
      child && marked.has(String(child.nodeId))
        ? marked.get(next.next().value ?? "")
        : child
    ),
  });
};

const newTabNote = "launchpad-accessibility-new-tab";
const hidden = {
  border: "0",
  clipPath: "inset(50%)",
  height: "1px",
  margin: "-1px",
  overflow: "hidden",
  padding: "0",
  position: "absolute",
  whiteSpace: "nowrap",
  width: "1px",
};
const isLink = (entry: Value) => idOf(entry).startsWith("link-item-");
const hasLinks = (entry: Value): boolean =>
  childrenOf(entry).some((child) => isLink(child) || hasLinks(child));
const hasNote = (entry: Value): boolean =>
  idOf(entry) === "launchpad-accessibility" ||
  childrenOf(entry).some((child) => hasNote(child));

/** Give the links of a launchpad the structure of a list for screen readers. */
const rewriteLinks = (
  entry: Fields,
  actions: Map<string, ActionData[]>,
  translated: boolean
): Fields => {
  const opensTab = (link: Fields) => {
    const action = actions
      .get(idOf(link))
      ?.find(
        ({ on, type }) => on === "click" && type === "@appcues/redirectTo"
      );
    return action
      ? action.config.openInNewWindow === true
      : childrenOf(link).some((child) =>
          idOf(child).startsWith("external-link-icon")
        );
  };
  const rewriteLink = (link: Fields) => {
    const isExternal = opensTab(link);
    const note = {
      nodeId: `${String(link.nodeId)}-new-tab`,
      props: { children: [" (opens in a new tab)"], is: "span", style: hidden },
      type: "primitive",
    };
    const item = mapChildren(link, (child) =>
      propsOf(child).is === "li"
        ? withProps(child, {
            children: [
              ...childrenOf(child),
              ...(isExternal && !translated ? [note] : []),
            ],
            "data-link-item-marker": "true",
            is: "div",
            style: { ...fieldsOf(propsOf(child).style), display: "list-item" },
          })
        : child
    );
    return isExternal && translated
      ? withProps(item, { "aria-describedby": newTabNote })
      : item;
  };
  const visit = (part: Fields): Fields => {
    const { is } = propsOf(part);
    if (is === "nav") {
      return mapChildren(withProps(part, { role: "none" }), visit);
    }
    if (is === "style") {
      return withProps(part, {
        children: childrenOf(part).map((rules) =>
          textOf(rules)
            ?.replaceAll(/\bli::marker/gu, "[data-link-item-marker]::marker")
            .replaceAll(
              /\.link-grid-item:nth-child\((?<index>\d+)\)/gu,
              "li:nth-child($<index>) > .link-grid-item"
            )
        ),
      });
    }
    return mapChildren(part, (child) => {
      if (is !== "ul" || !isLink(child)) {
        return visit(child);
      }
      return {
        nodeId: `${String(child.nodeId)}-item`,
        props: {
          children: [visit(rewriteLink(child))],
          is: "li",
          style: { display: "contents" },
        },
        type: "primitive",
      };
    });
  };
  return visit(entry);
};

/** Prepare the content of a step: link lists and the random order of options. */
export const prepareContent = (step: StepData, orders: Orders): Value => {
  const translated = hasNote(step.content);
  const visit = (entry: Fields): Fields => {
    const { blockType } = propsOf(entry);
    if (blockType === "Links") {
      return hasLinks(entry)
        ? rewriteLinks(entry, step.actions, translated)
        : entry;
    }
    if (
      ["SurveyMultiSelect", "SurveySingleSelect"].includes(String(blockType)) &&
      propsOf(entry)["data-appcues-survey-randomize"] === true &&
      textOf(entry.nodeId)
    ) {
      return shuffleOptions(entry, step.id, orders);
    }
    return mapChildren(entry, visit);
  };
  return isFields(step.content) ? visit(step.content) : step.content;
};
