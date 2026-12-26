import { fieldsOf, listOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Experiments } from "./experiments.js";
import type { Shown } from "./lifecycle.js";
import { decodeText } from "./parameters.js";
import type { SmartObject } from "./site.js";
import { queryValue } from "./urls.js";
import { newVersion } from "./versions.js";

export const isPreviewSession = () =>
  Boolean(queryValue("dyPreview")) ||
  location.search.includes("dyIsPreview=true") ||
  window.name === "dy_preview_session";

const toShown = ({ id, name }: { id: Value; name: string }): Shown => ({
  id,
  name,
});
const asText = ({ id, name }: Shown) => `${String(id)}:${name}`;
const isControlVariation = (object: SmartObject, shown?: Shown) =>
  Boolean(shown && object.variations[shown.name]?.isDoNothingCg);

const pinned = ({ pinnedVariation }: SmartObject): Shown | undefined => {
  const { id, name } = fieldsOf(pinnedVariation);
  return id === undefined ? undefined : { id, name: String(name) };
};
const countOf = ({ slideCount, variations }: SmartObject) =>
  Number(slideCount) ||
  Object.values(variations).filter(({ isDoNothingCg }) => !isDoNothingCg)
    .length;

/** Choose which variations of an experience a visitor sees. */
export const createDecider = (experiments: Experiments) => {
  const chooseSome = (object: SmartObject, count: number) =>
    (experiments.choose(object.experiment, count) ?? []).map(toShown);
  const store = (object: SmartObject, shown: Shown[]) => {
    const id = String(object.experiment);
    const experiment = experiments.find(object.experiment);
    if (experiment) {
      experiments.setStored(
        id,
        experiments.versionOf(id) ??
          newVersion(experiment, {
            page: experiments.pageNumber,
            session: String(experiments.attributionProps().sesLoadSeq),
          }),
        shown.map(asText)
      );
    }
  };
  /** The variation that a preview link names. */
  const previewed = (object: SmartObject): Shown | undefined => {
    if (!isPreviewSession()) {
      return;
    }
    const experience = decodeText(queryValue("dyExperienceId") ?? "");
    const [wanted] = decodeText(queryValue("dyVariationId") ?? "")
      .replaceAll(/[[\]\s]/gu, "")
      .split(",");
    const shown =
      wanted && experience === String(object.id) && object.variations[wanted]
        ? { id: Number(wanted), name: wanted }
        : pinned(object);
    if (shown) {
      store(object, [shown]);
    }
    return shown;
  };
  const chooseList = (object: SmartObject) => {
    const count = countOf(object);
    const first = pinned(object);
    if (!first) {
      return chooseSome(object, count);
    }
    const kept = experiments.kept(object.experiment)?.map(toShown);
    if (
      kept?.[0] &&
      (isControlVariation(object, kept[0]) ||
        (kept.length === Math.max(count, 1) &&
          String(kept[0].id) === String(first.id)))
    ) {
      return kept;
    }
    const others = chooseSome(object, Math.max(count - 1, 1));
    if (isControlVariation(object, others[0])) {
      store(object, others);
      return others;
    }
    const shown = count > 1 ? [first, ...others] : [first];
    store(object, shown);
    return shown;
  };
  return {
    affinity(object: SmartObject, answer: Value) {
      const {
        cgtgDecisionId,
        decisionId,
        expVerId,
        mech,
        subMechanisms,
        variations,
      } = fieldsOf(answer);
      const shown = listOf(variations)
        .map((item) => fieldsOf(item))
        .map(({ id, name }): Shown => ({ id, name: String(name) }));
      experiments.setAffinity(
        String(object.experiment),
        shown.map(({ id }) => String(id)),
        {
          decision: String(decisionId ?? ""),
          group: String(cgtgDecisionId ?? ""),
          mechanism: String(mech ?? ""),
          method: listOf(subMechanisms).join("."),
          version: String(expVerId ?? ""),
        }
      );
      experiments.announce(
        String(object.experiment),
        shown.map(({ id, name }) => ({ id, name }))
      );
      return shown;
    },
    /** Pop-ups, notifications and scripts always show one variation. */
    one: (object: SmartObject) => {
      const shown = previewed(object);
      return shown ? [shown] : chooseSome(object, 1);
    },
    tag(object: SmartObject) {
      if (object.objectType === 1 || object.objectType === 2) {
        return chooseList(object);
      }
      const shown = previewed(object);
      return shown ? [shown] : chooseSome(object, 1);
    },
  };
};
export type Decider = ReturnType<typeof createDecider>;
