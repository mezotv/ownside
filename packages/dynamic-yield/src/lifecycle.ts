import type { Fields, Value } from "@ownside/core/values";

import type { Experiments } from "./experiments.js";
import { decodeText } from "./parameters.js";
import type { Reports } from "./reports.js";
import type { LifecycleHooks, Runtime } from "./runtime.js";
import type { SmartObject } from "./site.js";
import { mechanisms, versionParts } from "./versions.js";

/** A variation that a campaign shows. The name is its key in the experience. */
export interface Shown {
  id: Value;
  name: string;
}
export interface Rendering {
  campaign: string;
  object: SmartObject;
  shown: Shown[];
}
const renderEvents = {
  list: ["dy-multiple-render", "Multiple Item Dynamic Content"],
  notification: ["dy-notification-render", "Notification Action"],
  overlay: ["dy-overlay-render", "Overlay Action"],
  script: ["dy-js-render", "Custom JavaScript Action"],
  single: ["dy-single-render", "Single Item Dynamic Content"],
  slider: ["dy-slider-render", "Slider Item Dynamic Content"],
} as const;

const named = (object: SmartObject, shown: Shown[]) =>
  shown.flatMap(({ name }): Fields[] => {
    const variation = object.variations[name];
    return variation ? [{ ...variation, id: name }] : [];
  });

/** Tell the page and Dynamic Yield what happens to a campaign. */
export const createLifecycle = (
  runtime: Runtime,
  experiments: Experiments,
  reports: Reports
) => {
  const { data, hooks, hub, signal } = runtime;
  const campaignOf = (id: string) => data.otags?.[id];
  /** Embedded campaigns have a numeric id, actions have a text. */
  const idFor = (id: string) =>
    campaignOf(id)?.subType === "tag" ? Number(id) : id;
  const nameOf = (id: string) => String(campaignOf(id)?.displayName ?? "");
  const isHidden = (id: string) => {
    const campaign = campaignOf(id);
    return Boolean(
      campaign?.internal || (campaign?.ignoreHooks && !campaign.previewKey)
    );
  };
  const guard = (name: keyof LifecycleHooks, task: () => void) => {
    if (signal.aborted) {
      return;
    }
    try {
      task();
    } catch (error) {
      hooks.onError?.(name, String(error));
    }
  };
  const run = (id: string, name: keyof LifecycleHooks, task: () => void) => {
    if (!isHidden(id)) {
      guard(name, task);
    }
  };
  const mechanism = (object: SmartObject) => {
    const id = String(object.experiment);
    const parts = experiments.versionOf(id)?.split(":") ?? [];
    return parts[versionParts.group];
  };

  return {
    beforeRun: (id: string) =>
      run(id, "beforeSmartExecution", () =>
        hooks.beforeSmartExecution?.(Number(id), nameOf(id))
      ),
    /** What the visitor counts as when the variation was drawn as a control. */
    controlMethod: (object: SmartObject) =>
      mechanism(object) === mechanisms.control
        ? object.gaControlGroupMethod
        : undefined,
    experienceSelected: (id: string, object: SmartObject) =>
      run(id, "afterExperienceSelected", () =>
        hooks.afterExperienceSelected?.(
          idFor(id),
          nameOf(id),
          decodeText(object.name),
          object
        )
      ),
    guard,
    /** What marks an element as a unit of an experience. */
    markFor(object: SmartObject, variation?: Value, index?: number) {
      const id = String(object.experiment);
      const { method, sesLoadSeq } = experiments.attributionProps(id);
      return {
        experiment: object.experiment,
        index,
        method,
        sesLoadSeq,
        variation,
        version: experiments.versionOf(id),
      };
    },
    rendered(
      kind: keyof typeof renderEvents,
      { campaign: id, object, shown }: Rendering
    ) {
      if (experiments.isInternal(String(object.experiment))) {
        return;
      }
      const [topic, label] = renderEvents[kind];
      const experienceName = decodeText(object.name) || "N/A";
      const detail: Fields = {
        experienceId: object.id,
        experienceName,
        experimentId: object.experiment,
        experimentVariations: shown.map((item) =>
          kind === "single" ? { name: item.name } : { ...item }
        ),
        tagId: Number(id),
        tagName: nameOf(id) || "N/A",
        variations: shown.map(({ name }) => ({
          variationId: name || "N/A",
          variationName: decodeText(object.variations[name]?.name) || "N/A",
        })),
      };
      run(id, "afterVariationRendered", () =>
        hooks.afterVariationRendered?.(
          idFor(id),
          nameOf(id),
          decodeText(object.name),
          object,
          named(object, shown),
          document.querySelector(`.dy_smart_object_${object.id}`)
        )
      );
      hub.publish(topic, label, detail);
      hub.publish("dy-after-render", label, detail);
    },
    /** Report that a variation counts as seen without watching an element. */
    reportSeen(object: SmartObject, variation: Value) {
      const id = String(object.experiment);
      reports.seen({
        attributionProps: experiments.attributionProps(id),
        expId: object.experiment,
        type: "ri",
        variationIds: [variation],
        versionDataStr: experiments.versionOf(id),
      });
    },
    variationSelected: (
      { campaign: id, object, shown }: Rendering,
      isControl: boolean
    ) =>
      run(id, "afterVariationSelected", () =>
        hooks.afterVariationSelected?.(
          idFor(id),
          nameOf(id),
          decodeText(object.name),
          object,
          named(object, shown),
          isControl
        )
      ),
  };
};
export type Lifecycle = ReturnType<typeof createLifecycle>;
