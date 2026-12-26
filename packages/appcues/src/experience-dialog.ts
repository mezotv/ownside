import { fieldsOf, isPresent, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { containerTag } from "./experience-find.js";
import { whenRevealed } from "./experience-overlay.js";
import { applyStyles } from "./experience-tree.js";
import type { HookCallback, Trait } from "./experience-types.js";

const cutoutId = "appcues-cutout-backdrop";
const customId = "appcues-custom-backdrop";
const spotlight = "apc-spotlight";
const dialogRules = ":where(dialog) { all: unset; }";
const backdropRules =
  "::backdrop { backdrop-filter: var(--backdrop-blur); background-color: var(--backdrop-color); }";
const cover: Fields = {
  height: "100vh",
  left: "0",
  pointerEvents: "none",
  position: "fixed",
  top: "0",
  width: "100vw",
};
const panels = ["top", "right", "bottom", "left"];
const px = (length: number) => `${length}px`;

const box = (styles: Fields, ...children: Node[]) => {
  const created = document.createElement("div");
  applyStyles(created, styles);
  created.append(...children);
  return created;
};

interface Cutout {
  root: HTMLElement;
  update: (hole: DOMRect) => void;
}
const softMargin = 1500;
/** Darken the page with a soft edge around the target. */
const softCutout = (): Cutout => {
  const light = box({
    border: `${px(softMargin)} solid transparent`,
    borderImage:
      "radial-gradient(transparent 2%, rgba(0,0,0,0.67) 28%) 49% 49% 49% 49%",
    boxShadow: "0 0 0 2500px rgba(0,0,0,0.67)",
    boxSizing: "border-box",
    pointerEvents: "none",
    position: "absolute",
  });
  light.className = spotlight;
  return {
    root: box({ ...cover, overflow: "hidden" }, light),
    update({ height, left, top, width }) {
      applyStyles(light, {
        height: px(height ? height + 2 * softMargin : 0),
        left: px(left - softMargin),
        top: px(top - softMargin),
        width: px(width ? width + 2 * softMargin : 0),
      });
    },
  };
};
/** Darken and block all of the page except the target. */
const hardCutout = (): Cutout => {
  const light = box({
    borderRadius: "0px",
    boxShadow: "0px 0px 0px 2000px rgba(0,0,0,0.5)",
    pointerEvents: "none",
    position: "relative",
  });
  light.className = spotlight;
  const frame = box(
    { overflow: "hidden", pointerEvents: "none", position: "absolute" },
    light
  );
  const sides = panels.map((name) => {
    const panel = box({
      background: "rgba(0,0,0,0.5)",
      pointerEvents: "all",
      position: "absolute",
    });
    panel.className = spotlight;
    panel.setAttribute("aria-label", `${name}-panel`);
    return panel;
  });
  return {
    root: box(cover, frame, ...sides),
    update({ bottom, height, left, right, top, width }) {
      const size = { height: px(height), width: px(width) };
      applyStyles(frame, { ...size, left: px(left), top: px(top) });
      applyStyles(light, size);
      const { innerHeight, innerWidth } = window;
      const areas = [
        [0, left, width, Math.max(0, top)],
        [0, right, Math.max(0, innerWidth - right), innerHeight],
        [bottom, left, width, Math.max(0, innerHeight - bottom)],
        [0, 0, Math.max(0, left), innerHeight],
      ] as const;
      for (const [index, [y, x, across, down]] of areas.entries()) {
        applyStyles(sides[index], {
          height: px(down),
          left: px(x),
          top: px(y),
          width: px(across),
        });
      }
    },
  };
};
const cutouts = new Map([
  ["hard", hardCutout],
  ["soft", softCutout],
]);

const findOne = (selector: string) => {
  try {
    return document.querySelector(selector);
  } catch {
    // The account wrote a selector that the browser does not know.
    return null;
  }
};
/** Keep the keyboard out of the page, except the part that holds the target. */
const blockPage = (selector: string) => {
  const target = findOne(selector);
  const blocked = [...document.body.children].filter(
    (item): item is HTMLElement =>
      item instanceof HTMLElement &&
      item.id !== cutoutId &&
      !item.tagName.toLowerCase().startsWith(containerTag) &&
      !item.inert &&
      !item.contains(target)
  );
  for (const item of blocked) {
    item.inert = true;
  }
  return () => {
    for (const item of blocked) {
      item.inert = false;
    }
  };
};
const nameDialog = (dialog: Element) => {
  if (dialog.getAttribute("aria-labelledby")) {
    return;
  }
  const heading = [...dialog.querySelectorAll("h1, h2, h3, h4, h5, h6")].find(
    (item) =>
      item.textContent.trim() &&
      !item.closest('[inert], [hidden], [aria-hidden="true"]')
  );
  const label = heading?.textContent.trim();
  if (label) {
    dialog.setAttribute("aria-label", label);
  } else {
    dialog.removeAttribute("aria-label");
  }
};
/** Show a dialog. The page keeps its place. */
const openDialog = (
  target: HTMLDialogElement,
  isModal: boolean,
  takesFocus: boolean
) => {
  if (!target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  nameDialog(target);
  const { scrollX: left, scrollY: top } = window;
  const wasOpen = target.open;
  if (isModal) {
    target.showModal();
  } else {
    target.show();
  }
  if (window.scrollX !== left || window.scrollY !== top) {
    window.scrollTo(left, top);
  }
  if (takesFocus && !wasOpen) {
    whenRevealed(target, () => {
      target.focus({ preventScroll: true });
      target.scrollTop = 0;
    });
  }
};

const setVariables: HookCallback = ({ getTraitConfig, updateRootStyle }) => {
  const { backdropBlur, backdropColor } = fieldsOf(getTraitConfig().variables);
  updateRootStyle(
    {
      ...(backdropBlur ? { "--backdrop-blur": backdropBlur } : null),
      ...(backdropColor ? { "--backdrop-color": backdropColor } : null),
    },
    { forceUpdate: true }
  );
};

/** Show the content in a dialog, with the backdrop that the account chose. */
export const dialog: Trait = ({ addHook }, base) => {
  const sheets = new Map<string, HTMLStyleElement>();
  let shown: HTMLDialogElement | undefined;
  let backdrop: HTMLElement | undefined;
  let cutout: Cutout | undefined;
  let following: AbortController | undefined;
  let unblock: (() => void) | undefined;
  const dropSheet = (name: string) => {
    sheets.get(name)?.remove();
    sheets.delete(name);
  };
  const setSheet = (name: string, rules: string) => {
    dropSheet(name);
    const sheet = document.createElement("style");
    sheet.textContent = rules;
    shown?.prepend(sheet);
    sheets.set(name, sheet);
  };
  const dropCutout = () => {
    following?.abort();
    unblock?.();
    unblock = undefined;
    cutout?.root.remove();
    cutout = undefined;
  };
  const spotlightOn = (target: string, kind: string, layer: number) => {
    const found = findOne(target);
    const created = found ? cutouts.get(kind)?.() : undefined;
    if (found && created) {
      created.root.id = cutoutId;
      applyStyles(created.root, { zIndex: layer });
      created.update(found.getBoundingClientRect());
      document.body.append(created.root);
      cutout = created;
      following = new AbortController();
      const { signal } = following;
      const update = () => {
        const current = findOne(target);
        if (current) {
          created.update(current.getBoundingClientRect());
        }
      };
      window.addEventListener("scroll", update, { capture: true, signal });
      window.addEventListener("resize", update, { signal });
    }
    if (kind === "hard") {
      unblock = blockPage(target);
    }
  };
  const drawBackdrop = (variables: Fields, isInline: boolean) => {
    backdrop?.remove();
    backdrop = undefined;
    if (document.querySelector(`#${customId}`)) {
      return;
    }
    backdrop = box({
      backdropFilter: variables.backdropBlur,
      backgroundColor: variables.backdropColor,
      inset: 0,
      pointerEvents: "none",
      position: "fixed",
      zIndex: variables.backdropZIndex,
    });
    backdrop.id = customId;
    if (isInline && shown) {
      shown.before(backdrop);
    } else {
      document.body.append(backdrop);
    }
  };

  if (base.backdrop === true && !base.customBackdrop && !base.target) {
    addHook("step.begin", setVariables);
    addHook("step.container_change", setVariables);
  }
  addHook("step.postrender", ({ getTraitConfig, step }) => {
    const config = {
      ...base,
      ...Object.fromEntries(
        Object.entries(getTraitConfig()).filter(([, value]) => isPresent(value))
      ),
    };
    const variables = fieldsOf(config.variables);
    const target = textOf(config.target) ?? "";
    const hasBackdrop = config.backdrop === true;
    const isModal = hasBackdrop && !config.customBackdrop && !target;
    const [found] = step.querySelector("dialog");
    // SAFETY: The selector only matches dialog elements.
    shown = found as HTMLDialogElement | undefined;
    if (shown) {
      if (hasBackdrop && config.customBackdrop) {
        drawBackdrop(variables, Boolean(config.inlineBackdrop));
      } else {
        backdrop?.remove();
        backdrop = undefined;
      }
      if (isModal) {
        setSheet("backdrop", backdropRules);
      } else {
        dropSheet("backdrop");
      }
      setSheet("dialog", dialogRules);
      applyStyles(shown, { zIndex: variables.dialogZIndex });
      shown.removeAttribute("autofocus");
      if (!isModal && !target) {
        return;
      }
      openDialog(shown, isModal, config.autoFocus !== false);
    }
    dropCutout();
    const kind = String(config.backdrop);
    if (target && cutouts.has(kind)) {
      spotlightOn(target, kind, Number(variables.dialogZIndex ?? 2) - 1);
    }
  });
  addHook("step.end", () => {
    shown?.close();
    dropSheet("backdrop");
    dropSheet("dialog");
    backdrop?.remove();
    dropCutout();
  });
};
