import { every, later } from "@ownside/core/client";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { matchesAddress, openAddress } from "./addresses.js";
import { pause, topic } from "./bus.js";
import type { Checklist, ChecklistView, Corner } from "./checklist-view.js";
import { createChecklistView, itemsOf } from "./checklist-view.js";
import { given, pageEvent } from "./events.js";
import type { PageEvent } from "./events.js";
import type { Hub } from "./hub.js";
import {
  readTab,
  readTabFields,
  tab,
  writeTab,
  writeTabFields,
} from "./keys.js";
import { mount } from "./mount.js";
import { node } from "./nodes.js";
import type { Themes } from "./themes.js";

const openDelay = 1000;
const announceLimit = 3000;
const pageInterval = 500;

const describe = (data: Fields, sessionId: string | undefined): Fields => ({
  checklistId: data.id,
  checklistName: data.internal_name,
  ...given({ campaignId: data.campaign_id, tacticId: data.tactic_id }),
  sessionId,
  timestamp: Date.now(),
});
/** The property that Appcues sets itself when an item only has to be used. */
const usedProperty = (item: Fields) => {
  const [first] = listOf(fieldsOf(item.conditions).and).map(fieldsOf);
  const { property, value } = fieldsOf(first?.properties);
  const own = `_checklist_item_${String(item.id)}_completed`;
  return property === own && value === "true" ? own : undefined;
};
/** Flows other than hotspots use the room of a checklist. */
const needsRoom = ([content]: Fields[]) => {
  const steps = Object.values(fieldsOf(fieldsOf(content?.attributes).steps));
  const first = steps.map(fieldsOf).find(({ index }) => index === 0);
  return Boolean(first?.step_type) && first?.step_type !== "hotspot-group";
};

const isBeingShown = ({ status }: Checklist) =>
  status === "ready" || status === "showing";

interface ChecklistParts {
  /** A flow is on the page that needs the room. */
  isCrowded: () => boolean;
  /** The lists of an answer, with the state of their items. */
  onUpdate: (lists: Fields[]) => void;
  themes: Themes;
}

/** Lists of tasks in a corner of the window. */
export const createChecklists = (
  hub: Hub,
  { isCrowded, onUpdate, themes }: ChecklistParts
) => {
  const { notices, signal, site } = hub;
  let lists: Checklist[] = [];
  let corner: Corner | undefined;
  let shown:
    | {
        holder: Element;
        id: string;
        stop: AbortController;
        view: ChecklistView;
      }
    | undefined;
  const reported = new Set<string>();
  const changed = topic();

  const event = (id: string, data: Fields, extra: Fields = {}) =>
    pageEvent(id, { ...describe(data, hub.sessionId()), ...extra });
  const itemEvent = (id: string, data: Fields, item: Fields) =>
    event(id, data, {
      checklistVersion: data.version_id,
      itemId: item.id,
      itemIndex: item.index,
      itemLabel: item.label,
    });
  const report = (entry: PageEvent) =>
    hub.report(String(entry.checklistId), entry);

  const find = (id: string) => lists.find((list) => list.id === id);
  const change = (id: string, values: Partial<Checklist>) => {
    lists = lists.map((list) =>
      list.id === id ? { ...list, ...values } : list
    );
    changed.emit();
  };
  const hide = () => {
    lists = lists.map((list) =>
      isBeingShown(list) ? { ...list, status: "hiding" } : list
    );
    changed.emit();
  };

  const toggle = (id: string) => {
    const list = find(id);
    if (list?.view === "expanded") {
      change(id, { view: "collapsed" });
      return;
    }
    change(id, { view: "expanded" });
    if (list?.data.open_behavior === "closed" && !reported.has(id)) {
      reported.add(id);
      report(event("checklist_shown", list.data));
    }
  };
  const dismiss = (id: string, completed: boolean) => {
    const list = find(id);
    if (!list) {
      return;
    }
    change(id, { confirming: false, status: "dismissed" });
    report(
      event(completed ? "checklist_dismissed" : "checklist_skipped", list.data)
    );
  };

  const runAction = async (
    action: Fields,
    list: Checklist,
    item: Fields,
    actionIndex: number
  ) => {
    const { action_type: type, params } = fieldsOf(action.attributes);
    const { flowId, new_tab: newTab, url } = fieldsOf(params);
    if (type === "show_flow") {
      if (flowId) {
        notices.show.emit({
          id: String(flowId),
          references: {
            campaignId: list.data.campaign_id ?? null,
            tacticId: list.data.tactic_id ?? null,
          },
        });
      }
      return true;
    }
    if (type !== "redirect") {
      return false;
    }
    const address = String(url);
    if (matchesAddress(address, location.href)) {
      return true;
    }
    await Promise.race([hub.announced(list.id), pause(signal, announceLimit)]);
    if (signal.aborted) {
      return false;
    }
    // The next page goes on with the action after this one.
    writeTabFields(tab.checklist, {
      actionIndex,
      checklist: { attributes: list.data, id: list.id },
      checklistId: list.id,
      itemId: item.id,
    });
    openAddress(signal, address, Boolean(newTab));
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const arrived = new AbortController();
    every(AbortSignal.any([signal, arrived.signal]), pageInterval, () => {
      if (matchesAddress(address, location.href)) {
        arrived.abort();
        writeTab(tab.checklist, null);
        resolve(true);
      }
    });
    return await promise;
  };
  const startItem = async (
    id: string,
    item: Fields,
    from: number,
    stored?: Checklist
  ) => {
    change(id, { view: "collapsed" });
    const list = find(id) ?? stored;
    if (!list) {
      return;
    }
    if (from === 0) {
      const property = usedProperty(item);
      if (item.state === "incomplete" && property) {
        hub.mergeUser({ [property]: true });
        hub.send({ properties: { [property]: true }, trigger: true });
      }
      report(itemEvent("checklist_item_started", list.data, item));
    }
    const actions = listOf(item.actions).map(fieldsOf);
    for (const [index, action] of actions.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- Each action starts when the one before it is done.
      if (index >= from && !(await runAction(action, list, item, index))) {
        return;
      }
    }
  };

  const ready = async (id: string) => {
    change(id, { status: "ready" });
    const list = find(id);
    await themes.load(list?.data.style);
    if (signal.aborted || !find(id)) {
      return;
    }
    if (isCrowded()) {
      hide();
    } else {
      change(id, { status: "showing" });
    }
    if (list?.data.progress_state !== "completed") {
      change(id, { view: "collapsed" });
    }
  };
  const open = async (list: Checklist) => {
    change(list.id, { view: "first" });
    await ready(list.id);
    later(signal, openDelay, () => {
      if (find(list.id)) {
        change(list.id, { view: "expanded" });
        report(event("checklist_shown", list.data));
      }
    });
  };
  const start = (list: Checklist) => {
    const behavior = list.data.open_behavior;
    const key = `${tab.checklistSeen}${list.id}`;
    const isOpened = behavior === "opened";
    if (behavior === "closed" || (!isOpened && readTab(key))) {
      void ready(list.id);
      return;
    }
    if (!isOpened) {
      writeTab(key, "1");
    }
    void open(list);
  };

  const close = () => {
    shown?.stop.abort();
    shown?.holder.remove();
    shown = undefined;
  };
  const draw = () => {
    const list = lists.find(
      ({ status }) => status === "ready" || status === "showing"
    );
    if (!list) {
      close();
      return;
    }
    if (shown?.id !== list.id || !shown.holder.isConnected) {
      close();
      const stop = new AbortController();
      const { id } = list;
      const style = themes.known(textOf(list.data.style));
      const view = createChecklistView(
        AbortSignal.any([signal, stop.signal]),
        style?.sheet ?? "",
        {
          ask: () => change(id, { confirming: true }),
          dismiss: (completed) => dismiss(id, completed),
          keep: () => change(id, { confirming: false }),
          leave() {
            if (find(id)?.view === "expanded") {
              change(id, { view: "collapsed" });
            }
          },
          minimize: () => change(id, { view: "collapsed" }),
          start: (item) => {
            void startItem(id, item, 0);
          },
          toggle: () => toggle(id),
        }
      );
      const holder = mount(
        site,
        node(
          "appcues-checklists",
          {
            "aria-label": "Contextual help checklist present on screen",
            role: "alert",
          },
          view.holder
        )
      );
      shown = { holder, id, stop, view };
    }
    shown.view.draw(list, corner);
  };
  changed.on(signal, draw);

  const unhide = () => {
    const first = lists.find(({ status }) => status === "hiding");
    if (!first) {
      return;
    }
    lists = lists.map((list) =>
      list.status === "hiding"
        ? { ...list, status: list === first ? "showing" : "ready" }
        : list
    );
    changed.emit();
    if (first.expandLater) {
      change(first.id, { expandLater: false, view: "expanded" });
    }
  };
  notices.crowded.on(signal, (isCrowdedNow) => {
    if (isCrowdedNow) {
      hide();
    } else {
      unhide();
    }
  });
  signal.addEventListener("abort", close, { once: true });

  /** Compare an entry of an answer with the list on the page. */
  const read = (entry: Value) => {
    const { checklist, state } = fieldsOf(entry);
    const data = fieldsOf(checklist);
    const {
      changed: isChanged,
      items: itemStates,
      status: progress,
    } = fieldsOf(state);
    const id = String(data.id);
    const known = find(id);
    const events: PageEvent[] = [];
    let status = known?.status;
    const states = listOf(itemStates).map(fieldsOf);
    const isManual = progress === "shown_manually";
    if (
      isChanged &&
      (progress === "completed" ||
        (isManual && states.every((item) => item.is_completed)))
    ) {
      events.push(event("checklist_completed", data));
    }
    if (isManual && known?.data.progress_state !== "shown_manually") {
      events.push(event("checklist_shown_manually", data));
      status = undefined;
    }
    const items = listOf(data.items)
      .map(fieldsOf)
      .map((item, index): Fields => {
        const { changed: isNew, is_completed: isDone } = states[index] ?? {};
        if (isDone && isNew) {
          events.push(itemEvent("checklist_item_completed", data, item));
        }
        return { ...item, state: isDone ? "complete" : "incomplete" };
      });
    const list: Checklist = {
      confirming: false,
      expandLater: false,
      view: undefined,
      ...known,
      data: { ...data, items, progress_state: progress },
      id,
      status,
    };
    return { events, isDismissed: progress === "dismissed", list };
  };
  const clear = () => {
    lists = [];
    changed.emit();
    onUpdate([]);
  };
  return {
    clear,
    isExpanded: (id: string) => find(id)?.view === "expanded",
    isShowing: (id: string) => find(id)?.status === "showing",
    /** Take over the lists of an answer. */
    async receive(answer: Fields, contents: Fields[]) {
      const entries = listOf(answer.checklists).map(read);
      if (entries.length === 0) {
        clear();
        return;
      }
      for (const { events, isDismissed, list } of entries) {
        for (const entry of isDismissed ? [] : events) {
          if (find(list.id)?.status === "hiding") {
            change(list.id, { expandLater: true });
          } else {
            change(list.id, { view: "expanded" });
          }
          report(entry);
        }
      }
      lists = entries.flatMap(({ isDismissed, list }) => {
        const { expandLater = false, view } = find(list.id) ?? {};
        return isDismissed ? [] : [{ ...list, expandLater, view }];
      });
      changed.emit();
      onUpdate(lists.map(({ data }) => data));
      if (needsRoom(contents)) {
        await notices.crowded.next(Boolean);
      }
      const [first] = lists;
      if (
        !first ||
        entries[0]?.isDismissed ||
        lists.every(({ status }) => status === "hiding")
      ) {
        return;
      }
      const current = lists.find(({ status }) => status === "showing");
      if (lists.every(({ status }) => !status)) {
        start(first);
      }
      if (current && current.id !== first.id) {
        change(current.id, { status: "ready" });
        if (first.status !== "showing") {
          start(first);
        }
      }
    },
    /** Continue with the actions of an item after its page has opened. */
    resume() {
      const stored = readTabFields(tab.checklist);
      if (!stored) {
        return;
      }
      writeTab(tab.checklist, null);
      const { attributes, id } = fieldsOf(stored.checklist);
      const list: Checklist = {
        confirming: false,
        data: fieldsOf(attributes),
        expandLater: false,
        id: String(id),
        status: undefined,
        view: undefined,
      };
      const item = itemsOf(list).find((entry) => entry.id === stored.itemId);
      if (item) {
        void startItem(
          String(stored.checklistId),
          item,
          Number(stored.actionIndex) + 1,
          list
        );
      }
    },
    setExpanded: (id: string, isExpanded: boolean) =>
      change(id, { view: isExpanded ? "expanded" : "collapsed" }),
    /** Share the corner with a launchpad. */
    share(at?: Corner) {
      corner = at;
      changed.emit();
    },
  };
};
export type Checklists = ReturnType<typeof createChecklists>;
