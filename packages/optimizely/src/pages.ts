import type { Fields } from "@ownside/core/values";

import { evaluate } from "./conditions.js";
import { activePages, setActive } from "./page-states.js";
import type {
  CodeCondition,
  EventDefinition,
  PageCondition,
  PageDefinition,
} from "./project.js";
import { describe } from "./runtime.js";
import type { Runtime } from "./runtime.js";
import { readTags } from "./tags.js";
import { matchesUrl } from "./urls.js";

export const parseTags = (runtime: Runtime, page: PageDefinition) => {
  const state = runtime.pageStates[page.id];
  if (state) {
    Object.assign(state.parsed, readTags(runtime, page));
  }
};
/** Read the tags of every active page again, because the document may differ. */
export const updateTags = (runtime: Runtime) => {
  for (const { id } of activePages(runtime)) {
    const page = runtime.catalog.pages[id];
    if (page) {
      parseTags(runtime, page);
    }
  }
};

type Leaf = Exclude<PageCondition, PageCondition[]>;
const isCode = (
  condition: Fields | CodeCondition
): condition is CodeCondition => condition["type"] === "custom_code";
const isEmpty = (condition: PageCondition | undefined) =>
  !condition || Object.keys(condition).length === 0;
/** Whether the current address and page code allow this page. */
const matchesPage = (runtime: Runtime, page: PageDefinition) => {
  const { staticConditions: conditions = null } = page;
  if (isEmpty(conditions)) {
    return true;
  }
  const used = new Set<string>();
  const matches = evaluate<Leaf>(conditions, (condition) => {
    // The code of a condition can end consent.
    if (runtime.signal.aborted) {
      return false;
    }
    const known: Fields | CodeCondition =
      condition instanceof Object ? condition : {};
    if (isCode(known)) {
      used.add(known.type);
      return known.value();
    }
    const { match, type, value } = known;
    if (type !== "url") {
      throw new Error(`Page / No matcher found for type=${String(type)}`);
    }
    used.add(type);
    return matchesUrl(location.href, {
      match: String(match),
      value: String(value),
    });
  });
  if (matches) {
    runtime.usage.feature("viewFeatures", [...used], page.id);
  }
  return Boolean(matches);
};

const eventsOf = ({ catalog }: Runtime, { id }: PageDefinition) =>
  Object.values(catalog.events).filter(({ pageId }) => pageId === id);
const isClick = ({ eventType }: EventDefinition) => eventType === "click";

export const deactivate = (runtime: Runtime, page: PageDefinition) => {
  if (!runtime.pageStates[page.id]?.isActive) {
    return;
  }
  setActive(runtime, page, false);
  runtime.log.info("Deactivated page", describe(page));
  runtime.events.lifecycle("pageDeactivated", { page });
  const names = new Set(eventsOf(runtime, page).map(({ apiName }) => apiName));
  runtime.clicks = runtime.clicks.filter(({ apiName }) => !names.has(apiName));
};

const activatePage = (
  runtime: Runtime,
  page: PageDefinition,
  tags: Fields | undefined
) => {
  const { clicks, events, log, pageStates, usage } = runtime;
  let matches = false;
  try {
    matches = matchesPage(runtime, page);
  } catch (error) {
    log.error("A page condition failed", describe(page), String(error));
  }
  if (!matches) {
    const state = pageStates[page.id];
    if (state && state.isActive === null) {
      setActive(runtime, page, false);
    }
    return false;
  }
  setActive(runtime, page, true);
  log.info("Activated page", describe(page));
  events.lifecycle("viewActivated", { metadata: tags, view: page });
  events.lifecycle("pageActivated", { page });
  usage.feature(
    "activationTypes",
    [page.activationType || "immediate"],
    page.id
  );
  clicks.push(...eventsOf(runtime, page).filter(isClick));
  return true;
};
/** Leave a page whose conditions no longer hold. */
const reconsider = (runtime: Runtime, page: PageDefinition) => {
  if (!page.deactivationEnabled) {
    return;
  }
  try {
    if (!matchesPage(runtime, page)) {
      deactivate(runtime, page);
    }
  } catch (error) {
    runtime.log.error("A page condition failed", describe(page), String(error));
  }
};
/** Activate the pages whose conditions hold and decide their campaigns. */
export const activatePages = (
  runtime: Runtime,
  pages: PageDefinition[],
  tags?: Fields
) => {
  const views = pages.filter((page) => {
    // A listener can end consent between two pages.
    if (runtime.signal.aborted) {
      return false;
    }
    if (runtime.pageStates[page.id]?.isActive) {
      reconsider(runtime, page);
      return false;
    }
    return activatePage(runtime, page, tags);
  });
  if (views.length) {
    runtime.events.lifecycle("viewsActivated", { views });
  }
};
/** Activate a page from a command, with tags that the page supplies. */
export const activateManually = (
  runtime: Runtime,
  page: PageDefinition,
  tags: Fields | undefined
) => {
  const state = runtime.pageStates[page.id];
  if (tags && state) {
    Object.assign(state.supplied, tags);
  }
  activatePages(runtime, [page], tags);
};

export const pagesOfType = ({ catalog }: Runtime, type: string) =>
  Object.values(catalog.pages).filter(
    ({ activationType }) => activationType === type
  );
export const isActivatedAtOnce = ({ activationType: type }: PageDefinition) =>
  !type || ["dom_changed", "immediate", "url_changed"].includes(type);
