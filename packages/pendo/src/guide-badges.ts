import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";
import { numberOf, textOf } from "@ownside/core/values";
import { isPassiveAddress } from "@ownside/widget/markup";

import type { Context } from "./context.js";
import { attachPointOf, mayMount } from "./guide-mount.js";
import type { NodeBuilder } from "./guide-nodes.js";
import { matchesContent } from "./guide-places.js";
import { setStyles } from "./guide-styles.js";
import type { Guide, Step } from "./guide-types.js";
import { isGuideShown } from "./guide-types.js";
import { at, fieldsAt, textAt } from "./paths.js";
import { matchesSelector } from "./selectors.js";
import { areaOf, boxOf, isVisible } from "./visibility.js";

const imageSize = 13;
const holdsNothing = /^(?:br|input|img|select|textarea)$/u;
const guideParts =
  /_pendo-(?:guide_|guide-tt_|backdrop|badge_)|pendo-guide-container/u;
const stylesOf = (text: string | undefined): Fields =>
  Object.fromEntries(
    (text ?? "").split(";").flatMap((rule) => {
      const place = rule.indexOf(":");
      return place > 0
        ? [[rule.slice(0, place).trim(), rule.slice(place + 1).trim()]]
        : [];
    })
  );
const isInGuide = (element: Element | null): boolean =>
  element !== null &&
  (guideParts.test(
    `${memberOf(element, "getAttribute").call(element, "class") ?? ""} ${memberOf(element, "id")}`
  ) ||
    isInGuide(memberOf(element, "parentElement")));

export interface Badge {
  element: HTMLElement;
  guide: Guide;
  place: () => void;
  remove: () => void;
  step: Step;
  target: Element;
  /** Show on the badge whether its guide is open. */
  update: (isOpen: boolean) => void;
}
interface GuideBadgesOptions {
  build: NodeBuilder;
  context: Context;
  findTarget: (step: Step) => Element | undefined;
  /** Whether a badge can show now, apart from its target. */
  isEligible: (guide: Guide) => boolean;
  onClose: (step: Step) => void;
  onOpen: (step: Step) => void;
  /** Open or close the guide of a badge. */
  onPress: (guide: Guide) => void;
}
const isCenter = ({ attributes }: Guide) => Boolean(attributes.resourceCenter);
/** The step that a badge stands beside. */
export const badgeStep = ({ attributes, steps }: Guide) =>
  attributes.badge
    ? steps.find(({ data }) => textOf(data.elementPathRule))
    : undefined;

const sourceOf = (event: MouseEvent) =>
  event.target instanceof Element ? event.target : null;
/** Put the badges of guides beside the elements they belong to. */
export const createGuideBadges = ({
  build,
  context,
  findTarget,
  isEligible,
  onClose,
  onOpen,
  onPress,
}: GuideBadgesOptions) => {
  const { config, signal } = context;
  const badges = new Map<string, Badge>();
  const draw = (guide: Guide, step: Step) => {
    const settings = fieldsAt(guide.attributes, "badge");
    const content = settings.domJson;
    if (
      guide.attributes.type === "building-block" &&
      at({ content }, "content")
    ) {
      const node = structuredClone(at(settings, "domJson"));
      const fields: Fields = fieldsAt({ node }, "node");
      const properties = fieldsAt(fields, "props");
      const style = fieldsAt(properties, "style");
      const isMirrored = properties["data-localization-direction"];
      const swaps =
        (isMirrored ||
          (isCenter(guide) && /^(?:ar|he)$/u.test(guide.language ?? ""))) &&
        !settings.ignoreRTL;
      const { element, removeRules } = build(
        {
          ...fields,
          props: {
            ...properties,
            style: {
              ...style,
              cursor: style.cursor ?? "pointer",
              ...(swaps && {
                left: style.right ?? "auto",
                right: style.left ?? "auto",
              }),
            },
          },
        },
        step,
        attachPointOf(config).getRootNode()
      );
      element.remove();
      element.classList.add("_pendo-badge_");
      return { element, removeRules };
    }
    const image = document.createElement("img");
    const source = textOf(settings.imageUrl);
    if (source && isPassiveAddress(source)) {
      image.src = source;
    }
    image.className = "_pendo-badge _pendo-badge_";
    setStyles(image, {
      height: numberOf(settings.height) || imageSize,
      width: numberOf(settings.width) || imageSize,
    });
    return {
      element: image,
      removeRules: () => {
        // A picture has no rules.
      },
    };
  };
  const create = (guide: Guide, step: Step, target: Element): Badge => {
    const settings = fieldsAt(guide.attributes, "badge");
    const { element, removeRules } = draw(guide, step);
    const own = new AbortController();
    const options = { signal: AbortSignal.any([signal, own.signal]) };
    const position = textOf(settings.position) ?? "top-right";
    const isInline = position.startsWith("inline");
    const shift = (name: string) =>
      Number(at(settings, `offsets.${name}`)) || 0;
    element.id = `_pendo-badge_${step.id}`;
    const placeInline = () => {
      if (settings.domJson) {
        setStyles(element, {
          display: "inline-block",
          "vertical-align": "text-bottom",
        });
      }
      setStyles(element, stylesOf(textAt(settings, "css")));
      const isOutside = holdsNothing.test(memberOf(target, "localName"));
      const holder = isOutside ? memberOf(target, "parentElement") : target;
      if (!holder || element.parentElement === holder) {
        return;
      }
      if (isOutside) {
        target.after(element);
      } else if (position === "inline-left") {
        target.prepend(element);
      } else {
        const inner = memberOf(target, "shadowRoot");
        (inner && !inner.querySelector("slot:not([name])")
          ? inner
          : target
        ).append(element);
      }
    };
    const placeOnTop = () => {
      if (position === "over" || !isCenter(guide)) {
        const area = areaOf(target);
        const rest =
          position === "over"
            ? {
                "background-color": "transparent",
                height: area.height,
                left: area.left,
                top: area.top,
                width: area.width,
              }
            : {
                left:
                  position === "top-left"
                    ? area.left + shift("left")
                    : area.right - shift("right"),
                top: area.top + shift("top"),
              };
        setStyles(element, {
          position: area.fixed ? "fixed" : "absolute",
          ...rest,
        });
      }
      if (!element.parentNode) {
        attachPointOf(config).append(element);
      }
    };
    const picture = element.querySelector<HTMLImageElement>(
      '[id^="pendo-image-badge-"]'
    );
    const closedSource = picture?.getAttribute("src");
    const openSource = textAt(settings, "openSrc");
    const update = (isOpen: boolean) => {
      element.classList.toggle("triggered", isOpen);
      if (!isCenter(guide)) {
        return;
      }
      const button = element.matches("button")
        ? element
        : (element.querySelector("button") ?? picture);
      button?.setAttribute("aria-expanded", String(isOpen));
      const source = isOpen ? openSource : closedSource;
      if (picture && openSource && source && isPassiveAddress(source)) {
        picture.src = source;
      }
    };
    element.addEventListener(
      "click",
      (event) => {
        onPress(guide);
        event.stopPropagation();
        event.preventDefault();
      },
      options
    );
    if (settings.preserveFocusOnClick) {
      element.addEventListener(
        "mousedown",
        (event) => event.preventDefault(),
        options
      );
    }
    let watch: AbortController | undefined;
    const follow = (
      check: (event: MouseEvent) => boolean,
      leave: () => void
    ) => {
      watch?.abort();
      const watching = new AbortController();
      watch = watching;
      document.addEventListener(
        "mousemove",
        (event) => {
          if (!check(event)) {
            watching.abort();
            leave();
          }
        },
        { signal: AbortSignal.any([options.signal, watching.signal]) }
      );
    };
    if (settings.useHover === "yes" || settings.showGuideOnBadgeHover) {
      element.addEventListener(
        "mouseover",
        () => {
          if (!isGuideShown(guide)) {
            onOpen(step);
          }
          follow(
            (event) => isInGuide(sourceOf(event)),
            () => onClose(step)
          );
        },
        options
      );
    }
    const isHidden =
      Boolean(settings.showBadgeOnlyOnElementHover) ||
      String(settings.showOnEvent).includes("hover");
    if (isHidden) {
      const [name, on, off] =
        position === "inline"
          ? ["visibility", "visible", "hidden"]
          : ["display", "inline", "none"];
      const hide = () => element.style.setProperty(name, off);
      target.addEventListener(
        "mouseover",
        () => {
          element.style.setProperty(name, on);
          follow(({ clientX, clientY, target: source }) => {
            const first = boxOf(target);
            const second = element.getBoundingClientRect();
            return (
              source === target ||
              source === element ||
              (clientX >= Math.min(first.left, second.left) &&
                clientX <= Math.max(first.right, second.right) &&
                clientY >= Math.min(first.top, second.top) &&
                clientY <= Math.max(first.bottom, second.bottom))
            );
          }, hide);
        },
        options
      );
      hide();
    }
    return {
      element,
      guide,
      place: isInline ? placeInline : placeOnTop,
      remove() {
        own.abort();
        removeRules();
        element.remove();
      },
      step,
      target,
      update,
    };
  };
  const remove = (guide: Guide | string) => {
    const id = guide instanceof Object ? guide.id : guide;
    badges.get(id)?.remove();
    badges.delete(id);
  };
  const place = (
    guide: Guide,
    claimed: Map<Element, boolean>,
    isWanted = isEligible(guide)
  ) => {
    const step = badgeStep(guide);
    const known = badges.get(guide.id);
    if (!step || !isWanted || !mayMount(context)) {
      remove(guide);
      return;
    }
    const target = known?.target ?? findTarget(step);
    const rules = step.data.elementContainsRulesList;
    const fits =
      target !== undefined &&
      isVisible(target) &&
      matchesSelector(target, textAt(step.data, "elementPathRule") ?? "") &&
      (!rules || matchesContent(target, rules));
    if (!target || !fits) {
      if (!step.view) {
        remove(guide);
      }
      return;
    }
    const other = claimed.get(target);
    if (other !== undefined && other !== guide.isTraining) {
      if (!step.view) {
        remove(guide);
      }
      return;
    }
    claimed.set(target, guide.isTraining);
    const badge = known ?? create(guide, step, target);
    badges.set(guide.id, badge);
    badge.place();
    if (!mayMount(context)) {
      badge.remove();
      badges.delete(guide.id);
    }
  };
  addEventListener(
    "scroll",
    () => {
      for (const badge of badges.values()) {
        if (isVisible(badge.target)) {
          badge.place();
        }
      }
    },
    { capture: true, passive: true, signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      for (const badge of badges.values()) {
        badge.remove();
      }
      badges.clear();
    },
    { once: true }
  );
  return {
    of: (guide: Guide | undefined) => guide && badges.get(guide.id),
    /** Place the badge of one guide, and leave the others where they are. */
    placeOne(guide: Guide, isWanted = isEligible(guide)) {
      if (signal.aborted) {
        return;
      }
      const claimed = new Map<Element, boolean>();
      for (const badge of badges.values()) {
        if (badge.guide.id !== guide.id) {
          claimed.set(badge.target, badge.guide.isTraining);
        }
      }
      place(guide, claimed, isWanted);
    },
    remove,
    removeAll() {
      for (const id of badges.keys()) {
        remove(id);
      }
    },
    /** Place the badges of these guides and take the others away. */
    update(guides: Guide[]) {
      const kept = new Set(guides.map(({ id }) => id));
      for (const id of badges.keys()) {
        if (!kept.has(id)) {
          remove(id);
        }
      }
      const claimed = new Map<Element, boolean>();
      for (const guide of guides) {
        place(guide, claimed);
      }
    },
  };
};
export type GuideBadges = ReturnType<typeof createGuideBadges>;
