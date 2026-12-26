import { every } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { Reports } from "./reports.js";
import type { Runtime } from "./runtime.js";

const usualInterval = 5000;
type ProductEvent = "PCLICK" | "PIMP" | "PRIMP";
type WidgetEvent = "WIMP" | "WRIMP";
export interface Slot {
  item: Fields;
  md?: Value;
  strId?: Value;
}
/** The products that Dynamic Yield recommends for one widget. */
export interface Recommendation extends Fields {
  fId?: Value;
  name?: string;
  wId?: Value;
}
interface Entry {
  md?: Value;
  pId?: Value[];
  strId: Value;
  type: string;
}
interface Widget {
  events: Entry[];
  expData: Value;
  fId: Value;
  fallbackData: Value;
}

/** Report which recommended products visitors saw and clicked. */
export const createRecommendationReports = (
  runtime: Runtime,
  reports: Reports
) => {
  const { consent, section, session, signal, state } = runtime;
  let pending = new Map<
    string,
    { context: Value; widgets: Map<string, Widget> }
  >();

  const widgetFor = (context: Value, answer: Recommendation) => {
    const key = JSON.stringify(context) ?? "";
    const group = pending.get(key) ?? { context, widgets: new Map() };
    pending.set(key, group);
    const id = String(answer.wId);
    const widget: Widget = group.widgets.get(id) ?? {
      events: [],
      expData: answer.expData,
      fId: answer.fId,
      fallbackData: answer.fallback,
    };
    group.widgets.set(id, widget);
    return widget;
  };
  const flush = () => {
    const groups = pending;
    pending = new Map();
    for (const { context, widgets } of groups.values()) {
      const { aud, cl, p, ses } = reports.visitorFields();
      const fields = {
        aud,
        cl,
        data: JSON.stringify({
          ctx: context,
          widgets: Object.fromEntries(widgets),
        }),
        expSes: session.number,
        p,
        sec: section,
        ses,
        uid: runtime.visitor(),
        ...reports.stamp(),
      };
      consent.whenAllowed(() => reports.beacon("rcomEvent", fields));
    }
  };
  return {
    addProduct(
      type: ProductEvent,
      context: Value,
      answer: Recommendation,
      { item, md, strId }: Slot
    ) {
      const widget = widgetFor(context, answer);
      const isSame = (entry: Entry) =>
        entry.type === type && entry.strId === strId;
      const known = widget.events.find(isSame);
      widget.events = [
        ...widget.events.filter((entry) => !isSame(entry)),
        { md: md || {}, pId: [...(known?.pId ?? []), item.sku], strId, type },
      ];
    },
    addWidget(
      type: WidgetEvent,
      context: Value,
      answer: Recommendation,
      strId: Value
    ) {
      widgetFor(context, answer).events.push({ strId, type });
    },
    flush,
    start() {
      every(signal, Number(state.rcomFlushTimer ?? usualInterval), flush);
    },
  };
};
export type RecommendationReports = ReturnType<
  typeof createRecommendationReports
>;
