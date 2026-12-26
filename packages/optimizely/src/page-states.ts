import type { Fields } from "@ownside/core/values";

import type { PageDefinition } from "./project.js";
import type { PageState } from "./records.js";
import type { Runtime } from "./runtime.js";

export const registerPages = (
  { pageStates }: Runtime,
  pages: { id: string; isActive?: boolean }[]
) => {
  for (const { id, isActive = null } of pages) {
    pageStates[id] = {
      activationEventId: null,
      id,
      isActive,
      parsed: {},
      supplied: {},
    };
  }
};
export const setActive = (
  { pageStates }: Runtime,
  { id }: PageDefinition,
  isActive: boolean
) => {
  const state = pageStates[id];
  if (!state) {
    throw new Error(`No view exists with id ${id}`);
  }
  state.isActive = isActive;
  if (!isActive) {
    state.parsed = {};
    state.supplied = {};
  }
};

/** Tags from the page itself, then those set for all pages, then for this one. */
export const tagsOf = ({ globalTags }: Runtime, state: PageState): Fields => ({
  ...state.parsed,
  ...globalTags,
  ...state.supplied,
});
export const activePages = ({ pageStates }: Runtime) =>
  Object.values(pageStates).filter(({ isActive }) => isActive);
export const activeTags = (runtime: Runtime): Fields =>
  Object.assign(
    {},
    ...activePages(runtime).map((state) => tagsOf(runtime, state))
  );
/** The tags of one page, or none while it is not active. */
export const pageTags = (
  runtime: Runtime,
  pageId: string | null | undefined
) => {
  const state = runtime.pageStates[pageId ?? ""];
  return state?.isActive ? tagsOf(runtime, state) : {};
};
