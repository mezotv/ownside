import { copyValue, fieldsOf, isPresent } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { parameter, withoutParameter } from "./addresses.js";
import { startAnswers } from "./answers.js";
import { createApi } from "./api.js";
import { topic } from "./bus.js";
import { createChecklists } from "./checklists.js";
import type { ActionCallback, Trait } from "./experience-types.js";
import { createExperiences } from "./experiences.js";
import { createExperiments } from "./experiments.js";
import { createFlowMenu } from "./flow-menu.js";
import type { FlowMenuOptions } from "./flow-menu.js";
import type { References } from "./flow.js";
import { isHotspots } from "./flow.js";
import { createFlows } from "./flows.js";
import { createHotspots } from "./hotspots.js";
import type { Hub } from "./hub.js";
import type { Identity } from "./identity.js";
import { forgetBrief, readBriefly, saved, tab, writeTab } from "./keys.js";
import { createLaunchpads } from "./launchpads.js";
import { createModal } from "./modal.js";
import { styleMounts } from "./mount.js";
import { createRuns } from "./runs.js";
import { createSurvey } from "./survey.js";
import { createThemes } from "./themes.js";
import { createTiming } from "./timing.js";
import type { Transport } from "./transport.js";

const orNull = (value: string | undefined) =>
  value === "null" || value === undefined ? null : value;

/** Parts of experiences that the page adds. */
export interface Extensions {
  actions: Map<string, ActionCallback>;
  traits: Map<string, Trait>;
}

/** Everything that Appcues puts on the page. */
export const createContent = (
  hub: Hub,
  identity: Identity,
  transport: Transport,
  extensions: Extensions,
  user: () => Promise<Fields>
) => {
  const { notices, signal, site, state } = hub;
  const api = createApi(hub);
  const timing = createTiming();
  const experiments = createExperiments(hub);
  const themes = createThemes(api, site);
  styleMounts(signal);

  const runs = createRuns({
    experiments,
    hub,
    themes,
    timing,
    views: new Map([
      ["modal", createModal],
      ["hotspot-group", createHotspots],
      ["satisfaction-survey", createSurvey],
    ]),
  });
  const flows = createFlows(runs, experiments, timing);
  /** Flows that were answered or fetched before. */
  const known = new Map<string, Fields>();
  let order: string[] = [];
  notices.cleared.on(signal, () => {
    known.clear();
    order = [];
  });
  const flowOf = async (id: string) => {
    const flow = known.get(id) ?? (await api.content(id));
    if (flow) {
      known.set(id, flow);
      order = [id];
    }
    return flow;
  };
  const updated = topic<Fields[]>();
  const arriving = topic<Fields[]>();
  const checklists = createChecklists(hub, {
    isCrowded() {
      const run = runs.current();
      return run !== undefined && !isHotspots(run.step);
    },
    onUpdate: updated.emit,
    themes,
  });
  const experiences = createExperiences(hub, {
    ...extensions,
    api,
    experiments,
    onShow: arriving.emit,
    overlay() {
      const run = runs.current();
      if (!run) {
        return;
      }
      return isHotspots(run.step) ? "hotspots" : "flow";
    },
    prefetch(id) {
      if (!known.has(id)) {
        void flowOf(id);
      }
    },
    themes,
  });
  notices.cleared.on(signal, () => {
    runs.clear();
    checklists.clear();
  });
  const launchpads = createLaunchpads(hub, transport, {
    api,
    checklists,
    running: experiences.launchpad,
    user,
  });
  updated.on(signal, launchpads.onChecklists);
  arriving.on(signal, (items) => {
    if (items.some(({ type }) => type === "launchpad")) {
      launchpads.define();
    }
    launchpads.onExperiences(items);
  });
  /** Checklists are shown through a property of the visitor. */
  const showChecklist = (id: string | null) => {
    if (id) {
      writeTab(`${tab.checklistSeen}${id}`, null);
    }
    identity.identify(String(hub.userId()), { _showChecklist: id });
  };
  const show = async (id: string, references?: References) => {
    const { flow, status } = runs.current() ?? {};
    if (flow?.id === id || flow?.data.migrated_from_step_id === id) {
      return;
    }
    const isBusy = status === "ready" || status === "showing";
    const clear = async () => {
      runs.cancelAttempts();
      await runs.close("other");
    };
    if (!isBusy) {
      await clear();
    }
    const content = await flowOf(id);
    if (isBusy) {
      await clear();
    }
    if (signal.aborted) {
      return;
    }
    if (content) {
      experiences.stopOverlays();
      flows.show(content, references);
      return;
    }
    const { checklist } = (await api.checklist(id)) ?? {};
    if (checklist) {
      const listId = String(fieldsOf(checklist).id);
      if (!checklists.isShowing(listId)) {
        showChecklist(listId);
      }
      return;
    }
    const experience = await api.experience(id);
    if (experience && !signal.aborted) {
      experiences.showOne(experience, references);
    }
  };
  notices.show.on(signal, ({ id, references }) => {
    void show(id, references);
  });

  notices.request.on(signal, ({ requestId }) =>
    timing.mark(requestId, "request")
  );
  notices.answer.on(signal, ({ request_id: id }) => {
    if (isPresent(id)) {
      timing.mark(String(id), "response");
    }
  });
  startAnswers(hub, experiments, {
    hasOverlay: () => runs.current() !== undefined || experiences.hasOverlay(),
    onChecklists(answer, contents) {
      void checklists.receive(answer, contents);
    },
    onSearch: launchpads.onSearch,
    show({ contents, experiences: found, isEvent, requestId }) {
      if (found.length > 0) {
        experiences.show(found);
      }
      for (const flow of contents) {
        known.set(String(flow.id), flow);
      }
      if (contents.length > 0) {
        order = contents.map(({ id }) => String(id));
      }
      void flows.choose(contents, { override: isEvent, requestId });
    },
  });

  /** Content that the address or the previous page asks for. */
  const showRequested = () => {
    const shown = parameter("showappcue");
    if (shown) {
      history.replaceState(
        history.state,
        "",
        withoutParameter(location.href, "showappcue")
      );
    }
    const asked = shown ?? parameter("appcue");
    const next = readBriefly(saved.nextContent);
    const references = {
      campaignId: orNull(readBriefly(saved.nextCampaign)),
      tacticId: orNull(readBriefly(saved.nextTactic)),
    };
    for (const key of [
      saved.nextContent,
      saved.nextCampaign,
      saved.nextTactic,
    ]) {
      if (next) {
        forgetBrief(key);
      }
    }
    const id = asked ?? next;
    if (id) {
      notices.show.emit({ id, references: asked ? undefined : references });
    }
    return Boolean(id);
  };
  /** Continue or start what belongs to this page. */
  const check = async () => {
    const url = location.href;
    state.checked = { complete: false, url };
    const resumed = await flows.resume(flowOf);
    const continued = await experiences.resume();
    const started = (!resumed && showRequested()) || resumed || continued;
    if (!signal.aborted) {
      state.checked = { complete: true, url: location.href };
      state.started = true;
      notices.checked.emit();
    }
    return started;
  };

  return {
    /** The visitor opened another page without a reload. */
    async changePage() {
      runs.cancelAttempts();
      experiences.leavePage();
      if (!(await check())) {
        await flows.leavePage();
      }
    },
    check,
    /** Take a checklist away that `show` asked for. */
    clearShow: () => showChecklist(null),
    experience: {
      pause: experiences.pause,
      resume: experiences.restart,
      show: (data: Fields) => experiences.show([data]),
    },
    forget(properties: Fields) {
      identity.identify(String(hub.userId()), properties);
    },
    /** Copies of the flows that the client knows, in the form of Appcues' script. */
    inspect: () =>
      copyValue({
        content: Object.fromEntries(known),
        currentContent: { ...runs.current()?.flow.data },
        orderedContent: order,
      }),
    /** Add a bell with a list of flows to an element of the page. */
    loadLaunchpad(selector: string, options: FlowMenuOptions = {}) {
      createFlowMenu(hub, api, show, selector, options);
    },
    show,
    /** Continue a checklist item whose page has just opened. */
    start: checklists.resume,
  };
};
export type Content = ReturnType<typeof createContent>;
