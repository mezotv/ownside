import { isNumber, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Send } from "./commands.js";
import type { Google } from "./google.js";
import type { Lifecycle, Shown } from "./lifecycle.js";
import type { Notifications } from "./notification.js";
import type { Overlays, Popup } from "./overlay.js";
import type { Recommendations } from "./recommendations.js";
import type { Renderer } from "./render.js";
import { readMarkup } from "./render.js";
import type { Reports } from "./reports.js";
import type { Runtime } from "./runtime.js";
import type { Campaign, SmartObject, Variation } from "./site.js";
import { showSlider } from "./slider.js";
import type { Slide } from "./slider.js";
import { addStyle } from "./styles.js";
import type { Units } from "./units.js";

export interface Chosen {
  campaign: string;
  object: SmartObject;
  shown: Shown[];
  /** The content of each variation, in the same order. */
  variations: Variation[];
}
export interface TagView {
  element: HTMLElement;
  /** Work for after the element is on the page. */
  finish: () => void;
  isControl: boolean;
  /** Start to watch the variations and announce them. */
  mark: () => void;
}
const unitClass = ({ id }: SmartObject) => `dy_unit dy_smart_object_${id}`;
const asNumber = (value: Value, usual?: number) =>
  value === undefined || value === null || value === "" ? usual : Number(value);
const asOpacity = (value: Value) =>
  isText(value) || isNumber(value) ? value : undefined;
/** The settings that overlays and notifications share. */
const popupFor = (object: SmartObject): Popup => ({
  background: asNumber(object.background),
  closing: asNumber(object.closing),
  delay: asNumber(object.delay),
  duration: asNumber(object.duration),
  hideAnimation: Number(object.hideAnimation || 1),
  hideDuration: Number(object.hideDuration || 200),
  opacity: asOpacity(object.opacity),
  position: asNumber(object.position),
  showAnimation: Number(object.showAnimation || 1),
  showDuration: Number(object.showDuration || 200),
});

const isControl = ({ shown, variations, object }: Chosen) => {
  const [first] = shown;
  return Boolean(
    variations[0]?.isDoNothingCg ??
    (first && object.variations[first.name]?.isDoNothingCg)
  );
};

/** Put the variations of a campaign on the page. */
export const createShow = (
  runtime: Runtime,
  {
    google,
    lifecycle,
    notifications,
    overlays,
    recommendations,
    renderer,
    reports,
    send,
    units,
  }: {
    google: Google;
    lifecycle: Lifecycle;
    notifications: Notifications;
    overlays: Overlays;
    recommendations: Recommendations;
    renderer: Renderer;
    reports: Reports;
    send: Send;
    units: Units;
  }
) => {
  const { counters, data, hub, nonce, signal } = runtime;
  const report = ({ object }: Chosen, variations: Value[]) =>
    reports.impression(String(object.experiment), variations);
  const markUnit = (
    element: Element,
    { object }: Chosen,
    { id, name }: Shown,
    index?: number
  ) => {
    if (object.variations[name]?.doNotMarkUnit === true) {
      lifecycle.reportSeen(object, id);
    } else {
      units.mark(element, lifecycle.markFor(object, id, index));
    }
  };
  const build = (
    { campaign, object, shown, variations }: Chosen,
    index: number,
    options: { className: string; inline: boolean; item?: Fields }
  ) => {
    const item = shown[index] ?? { id: null, name: "" };
    const variation = variations[index] ?? {};
    const rendered = renderer.build(
      { campaign, object, shown: item, variation },
      options
    );
    return {
      element: rendered.element,
      finish() {
        rendered.finish();
        if (variation.renderType === "rcom") {
          void recommendations.render({
            campaign,
            element: rendered.element,
            object,
            onScript: (script) =>
              runtime.hooks.onCampaignScript?.({
                campaignId: Number(campaign),
                experienceId: object.id,
                variationId: Number(item.id),
                ...script,
              }),
            shown: item,
            variation,
          });
        }
      },
      isRecommendation: variation.renderType === "rcom",
    };
  };
  const tellGoogle = (
    { campaign, object, shown }: Chosen,
    kind: "action" | "object",
    controlMethod: Value
  ) =>
    google.report({
      campaign,
      controlMethod,
      kind,
      names: shown.map(({ name }) => name),
      object,
    });

  const single = (chosen: Chosen, inline: boolean): TagView => {
    const { campaign, object, shown } = chosen;
    const control = isControl(chosen);
    const view = build(chosen, 0, { className: unitClass(object), inline });
    lifecycle.variationSelected(chosen, control);
    tellGoogle(chosen, "object", lifecycle.controlMethod(object));
    if (!data.otags?.[campaign]?.hasRcom || control) {
      report(
        chosen,
        shown.map(({ id }) => id)
      );
    }
    return {
      element: view.element,
      finish: view.finish,
      isControl: control,
      mark() {
        if (!control && shown[0]) {
          markUnit(view.element, chosen, shown[0]);
        }
        lifecycle.rendered("single", chosen);
      },
    };
  };
  const slider = (chosen: Chosen, inline: boolean): TagView => {
    const { object, shown } = chosen;
    const root = document.createElement("div");
    root.className = unitClass(object);
    const views = shown.map((_item, index) =>
      build(chosen, index, { className: "", inline })
    );
    tellGoogle(chosen, "object", object.gaControlGroupMethod);
    report(
      chosen,
      shown.map(({ id }, idx) => ({ id, idx }))
    );
    lifecycle.variationSelected(chosen, isControl(chosen));
    return {
      element: root,
      finish() {
        // The slides are added when the slider starts.
      },
      isControl: isControl(chosen),
      mark() {
        showSlider(
          root,
          views.map(({ element }, index): Slide => ({
            element,
            id: shown[index]?.id,
          })),
          {
            height: Number(object.height ?? 0),
            mark: lifecycle.markFor(object),
            scrollSpeed: Number(object.autoScrollSpeed ?? 0),
            width: Number(object.width ?? 0),
          },
          { signal, units }
        );
        for (const { finish } of views) {
          finish();
        }
        lifecycle.rendered("slider", chosen);
      },
    };
  };
  const list = (
    chosen: Chosen,
    inline: boolean,
    embed: Campaign["embedOptions"]
  ): TagView => {
    const { campaign, object, shown } = chosen;
    const container = renderer.container(
      { campaign, object, shown: shown[0] ?? { id: null, name: "" } },
      embed
    );
    const separator = String(object.htmlSeparator ?? "");
    const views = shown.map(({ id }, index) => {
      const view = build(chosen, index, {
        className: `${unitClass(object)}_${String(id)}`,
        inline,
        item: embed?.variations ?? {},
      });
      container.element.append(view.element);
      if (index + 1 < shown.length) {
        container.element.append(readMarkup(separator).content);
      }
      return view;
    });
    tellGoogle(chosen, "object", object.gaControlGroupMethod);
    report(
      chosen,
      shown.map(({ id }, idx) => ({ id, idx }))
    );
    lifecycle.variationSelected(chosen, isControl(chosen));
    if (container.after) {
      container.element.append(readMarkup(container.after).content);
    }
    return {
      element: container.element,
      finish() {
        for (const { finish } of views) {
          finish();
        }
        container.finish();
      },
      isControl: isControl(chosen),
      mark() {
        if (!isControl(chosen)) {
          for (const [index, item] of shown.entries()) {
            const view = views[index];
            if (view) {
              markUnit(view.element, chosen, item, index);
            }
          }
        }
        lifecycle.rendered("list", chosen);
      },
    };
  };

  const popup = (chosen: Chosen, kind: "notification" | "overlay") => {
    const { campaign, object, shown } = chosen;
    const view = build(chosen, 0, {
      className: unitClass(object),
      inline: true,
    });
    if (!view.isRecommendation) {
      report(
        chosen,
        shown.map(({ id }) => id)
      );
    }
    const options: Popup = {
      ...popupFor(object),
      onClosed: () => counters.mark(`closeAction_${campaign}`),
    };
    const opened = () => {
      if (shown[0]) {
        units.mark(view.element, lifecycle.markFor(object, shown[0].id));
      }
      view.finish();
    };
    const openNotification = () =>
      notifications.show(campaign, view.element, options, (hide) => {
        opened();
        if (
          Number(object.frequency) === 0 &&
          data.otags?.[campaign]?.isSPACompat
        ) {
          hub.once("dy-pageview", hide);
        }
      });
    // Popups open once the server knows the visitor.
    send("callback", () => {
      if (kind === "overlay") {
        overlays.show(view.element, options, opened);
      } else {
        openNotification();
      }
      lifecycle.rendered(kind, chosen);
    });
  };
  const script = (chosen: Chosen) => {
    const { campaign, object, shown, variations } = chosen;
    const [item] = shown;
    if (!item) {
      return;
    }
    report(chosen, [item.id]);
    const { css, js, run } = renderer.script({
      campaign,
      object,
      shown: item,
      variation: variations[0] ?? {},
    });
    if (css) {
      addStyle(css, signal, nonce);
    }
    run(js);
    lifecycle.reportSeen(object, item.id);
    send("callback", () => lifecycle.rendered("script", chosen));
  };

  return {
    /** Run an action: an overlay, a notification or a script. */
    action(chosen: Chosen) {
      const { object, shown } = chosen;
      tellGoogle(chosen, "action", lifecycle.controlMethod(object));
      const control = isControl(chosen);
      lifecycle.variationSelected(chosen, control);
      if (signal.aborted) {
        return;
      }
      if (control) {
        for (const { id } of shown) {
          report(chosen, [id]);
          lifecycle.reportSeen(object, id);
        }
      } else if (object.objectType === 3) {
        popup(chosen, "overlay");
      } else if (object.objectType === 4) {
        popup(chosen, "notification");
      } else if (object.objectType === 5) {
        script(chosen);
      } else {
        report(
          chosen,
          shown.map(({ id }) => id)
        );
      }
    },
    /** Count an element that a control group keeps as it is. */
    markControl(element: Element, { object, shown }: Chosen) {
      element.classList.add(...unitClass(object).split(" "));
      if (shown[0]) {
        units.mark(element, lifecycle.markFor(object, shown[0].id));
      }
    },
    /** Build the content of a tag. */
    tag(chosen: Chosen, inline: boolean, embed: Campaign["embedOptions"]) {
      const { objectType } = chosen.object;
      if (objectType === 1) {
        return slider(chosen, inline);
      }
      return objectType === 2
        ? list(chosen, inline, embed)
        : single(chosen, inline);
    },
  };
};
export type Show = ReturnType<typeof createShow>;
export const touchPointsOf = ({ variations }: Chosen) =>
  listOf(variations[0]?.touchPoints).map(String);
