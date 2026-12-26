import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { node } from "./dom.js";
import { metaOf } from "./forms-field.js";
import type { FormSetup } from "./forms-options.js";

/** Forms with a newer theme live in a frame, unless the page brings its own CSS. */
export const wantsFrame = (
  definition: Fields,
  { css, isInsideFrame, pageId, renderFrame }: Fields
) => {
  const { rawHtmlAccess, renderShell } = fieldsOf(definition.scopes);
  const { metaData, themeName } = fieldsOf(definition.form);
  const isRaw =
    rawHtmlAccess === true && metaOf(metaData).get("renderRawHtml") === "true";
  const isThemed =
    !isRaw && css === undefined && Boolean(themeName) && themeName !== "legacy";
  return (
    renderFrame === true ||
    (!isInsideFrame && !pageId && (renderShell === true || isThemed))
  );
};

interface FramePage {
  hbspt?: {
    forms?: {
      shellObservers?: Record<string, ResizeObserver>;
      shells?: number;
    };
  };
}
interface FrameHost {
  begin: (target: HTMLElement, setup: FormSetup) => void;
  instanceId: string;
  setup: FormSetup;
  signal: AbortSignal;
  target: HTMLElement;
}
let count = 0;
const outer = new Set(["css", "cssClass", "target"]);
/** The options of a form in a frame, which describe the page around it. */
const setupIn = (
  { callbacks, values }: FormSetup,
  shellId: number,
  id: string
) => {
  const rest = Object.fromEntries(
    Object.entries(values).filter(([name]) => !outer.has(name))
  );
  return {
    callbacks,
    values: {
      pageTitle: document.title,
      pageUrl: location.href,
      referrer: document.referrer,
      ...rest,
      isInsideFrame: true,
      shellId,
      target: `#${id}`,
    },
  };
};
/** Show a form in a frame of the same origin, which is as high as the form. */
export const openFrame = ({
  begin,
  instanceId,
  setup,
  signal,
  target,
}: FrameHost) => {
  const page: FramePage & Window = window;
  page.hbspt ??= {};
  page.hbspt.forms ??= {};
  const { forms } = page.hbspt;
  const id = forms.shells ?? count;
  count = id + 1;
  forms.shells = count;
  forms.shellObservers ??= {};
  const { shellObservers } = forms;
  const frame = node("iframe", {
    class: "hs-form-iframe",
    id: `hs-form-iframe-${id}`,
    scrolling: "no",
    style:
      "position: static; border: none; display: block; overflow: hidden; width: 100%;",
    title: `Form ${id}`,
    width: "100%",
  });
  signal.addEventListener("abort", () => frame.remove(), { once: true });
  frame.addEventListener(
    "load",
    () => {
      const inside = frame.contentDocument;
      if (!inside) {
        return;
      }
      const base = inside.createElement("base");
      base.href = location.href;
      base.target = "_parent";
      const style = inside.createElement("style");
      style.textContent =
        ".hs-form * { box-sizing: border-box; } body { margin: 0 }";
      inside.head.append(base, style);
      const place = inside.createElement("div");
      place.id = `hbspt-form-${instanceId}`;
      place.className = "hbspt-form";
      place.dataset.hsFormsRoot = "true";
      inside.body.append(place);
      begin(place, setupIn(setup, id, place.id));
      const observer = new ResizeObserver(([entry]) => {
        if (entry) {
          const { height } = entry.contentRect;
          frame.setAttribute("height", String(height));
          frame.style.height = `${height}px`;
        }
      });
      observer.observe(place);
      shellObservers[id] = observer;
      signal.addEventListener(
        "abort",
        () => {
          observer.disconnect();
          Reflect.deleteProperty(shellObservers, id);
        },
        { once: true }
      );
    },
    { once: true, signal }
  );
  target.replaceChildren(frame);
};
