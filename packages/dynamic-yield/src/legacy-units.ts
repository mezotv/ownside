import { later } from "@ownside/core/client";
import { isNumber } from "@ownside/core/values";
import { safeLink, safeMedia } from "@ownside/widget/urls";

import type { Answer, Choices } from "./choices.js";
import type { Experiments } from "./experiments.js";
import { decodeText } from "./parameters.js";
import { readMarkup } from "./render.js";
import type { Runtime } from "./runtime.js";
import type { Experiment, Identifier } from "./site.js";
import { showSlider } from "./slider.js";
import { createStyle } from "./styles.js";
import type { Units } from "./units.js";

const sizeOf = ({ elementHeight, elementWidth }: Experiment) => ({
  height: elementHeight ?? 0,
  width: elementWidth ?? 0,
});
/** Put a unit into its target, or next to the last script of the page. */
const insert = (unit: HTMLElement, target?: string) => {
  const place = target
    ? document.querySelector(`#${CSS.escape(target)}`)
    : undefined;
  const parent = place ?? [...document.scripts].at(-1)?.parentElement;
  parent?.append(unit);
};
const linkTo = (content: Element, address: string, target?: string) => {
  const link = document.createElement("a");
  link.setAttribute(
    "href",
    address.startsWith("#") ? address : (safeLink(address) ?? "#")
  );
  link.target = target || "_top";
  link.append(content);
  return link;
};
/** A link with an image, as old sliders show. */
export const slideFor = (
  {
    image_click_url,
    image_click_url_target,
    image_url,
  }: Record<string, string>,
  height: number
) => {
  const image = document.createElement("img");
  image.src = safeMedia(image_url ?? "") ?? "";
  image.setAttribute(
    "style",
    `width:100%;height:100%;max-height:${height}px;border:none;`
  );
  return linkTo(image, image_click_url || "#", image_click_url_target);
};
const picture = (address: string, width: number, height: number) => {
  const image = document.createElement("img");
  image.src = safeMedia(address) ?? "";
  image.setAttribute("width", String(width));
  image.setAttribute("height", String(height));
  image.setAttribute("style", "border:none;");
  return image;
};

const missing = (name: Identifier, gap = " "): Answer => {
  const exp = isNumber(name) ? name : Number.NaN;
  return { code: 0, exp, msg: `experiment ${exp}${gap}is not defined` };
};

/** Images, sliders and containers that show an experiment without a campaign. */
export const createLegacyUnits = (
  runtime: Runtime,
  {
    choices,
    experiments,
    units,
  }: { choices: Choices; experiments: Experiments; units: Units }
) => {
  const { hooks, nonce, signal } = runtime;
  const find = (name: Identifier) => {
    const id = experiments.idOf(name);
    const experiment = experiments.find(name);
    return id === undefined || !experiment
      ? undefined
      : { experiment, id, key: Number(id) };
  };
  const markFor = (id: string, variation?: number) => ({
    experiment: Number(id),
    variation,
    version: experiments.versionOf(id),
  });
  const mark = (unit: HTMLElement, id: string, variation?: number) =>
    units.mark(unit, markFor(id, variation));
  const guarded = (name: Identifier, kind: string, work: () => Answer) => {
    try {
      return work();
    } catch (error) {
      hooks.onError?.(kind, String(error));
      return {
        code: 0,
        exp: name,
        msg: `error while executing make smart ${kind} on experiment ${name}`,
      } satisfies Answer;
    }
  };
  /** Choose one variation of an experiment. */
  const chosen = (name: Identifier) => {
    const found = find(name);
    const position = found ? choices.chooseVariation(found.key) : 0;
    const variation = found?.experiment.variations[position];
    return found && variation ? { ...found, variation } : undefined;
  };

  return {
    smartContainer: (name: Identifier, target?: string, asHtml = false) =>
      guarded(name, "image", () => {
        const found = chosen(name);
        if (!found) {
          return missing(name);
        }
        const { experiment, id, key, variation } = found;
        const { css_code, html_code, js_code } = variation.props ?? {};
        if (html_code === undefined) {
          return {
            code: 0,
            exp: key,
            msg: `experiment ${id} has no container variation ${variation.id}`,
            v: variation.id,
          };
        }
        const { height, width } = sizeOf(experiment);
        const { content, scripts } = readMarkup(decodeText(html_code));
        const style = createStyle(decodeText(css_code), nonce);
        const unit = document.createElement(asHtml ? "div" : "iframe");
        unit.className = `dy_unit dy_container_${id}`;
        if (unit instanceof HTMLIFrameElement) {
          unit.setAttribute("scrolling", "no");
          unit.setAttribute(
            "style",
            `overflow:hidden;background-color:#ffffff;border:0;width:${width}px;height:${height}px;`
          );
          unit.setAttribute("width", String(width));
          unit.setAttribute("height", String(height));
        } else {
          unit.append(style, content);
        }
        insert(unit, target);
        const page =
          unit instanceof HTMLIFrameElement ? unit.contentDocument : undefined;
        if (page) {
          page.head.append(style);
          page.body.setAttribute(
            "style",
            `margin:0;position: absolute;width:${width}px;height:${height}px;`
          );
          page.body.append(content);
        }
        for (const { code, source } of [
          ...scripts,
          { code: decodeText(js_code), source: undefined },
        ]) {
          if (code.trim() || source) {
            hooks.onCampaignScript?.({
              campaignId: 0,
              code,
              element: unit,
              experienceId: key,
              source,
              variationId: variation.id,
            });
          }
        }
        mark(unit, id, variation.id);
        return {
          code: 1,
          exp: key,
          msg: `executing make smart image on experiment ${id}`,
        };
      }),
    smartImage: (name: Identifier, target?: string) =>
      guarded(name, "image", () => {
        const found = chosen(name);
        if (!found) {
          return missing(name);
        }
        const { experiment, id, key, variation } = found;
        const { image_click_url, image_click_url_target, image_url } =
          variation.props ?? {};
        if (image_url === undefined) {
          return {
            code: 0,
            exp: key,
            msg: `experiment ${id} has no image variation ${variation.id}`,
            v: variation.id,
          };
        }
        const { height, width } = sizeOf(experiment);
        const image = picture(image_url, width, height);
        const unit = document.createElement("div");
        unit.className = `dy_unit dy_image_${id}`;
        unit.append(
          image_click_url
            ? linkTo(image, image_click_url, image_click_url_target)
            : image
        );
        insert(unit, target);
        mark(unit, id, variation.id);
        return {
          code: 1,
          exp: key,
          msg: `executing make smart image on experiment ${id}`,
        };
      }),
    smartSlider: (name: Identifier, target?: string) =>
      guarded(name, "slider", () => {
        const found = find(name);
        if (!found) {
          return missing(name, "");
        }
        const { experiment, id, key } = found;
        const { height, width } = sizeOf(experiment);
        const shown = choices.chooseMultipleVariations(
          key,
          experiment.slideCount || experiment.variations.length
        );
        const unit = document.createElement("div");
        unit.setAttribute(
          "style",
          `position:relative;max-width:${width}px;max-height:${height}px;`
        );
        unit.className = `dy_unit dy_slider_${id}`;
        insert(unit, target);
        const slides = shown.flatMap((choice) => {
          const props = experiment.variations.find(
            (item) => isNumber(choice.id) && item.id === choice.id
          )?.props;
          return props?.image_url === undefined
            ? []
            : [
                {
                  element: slideFor(props, height),
                  id: choice.id,
                },
              ];
        });
        later(signal, 0, () =>
          showSlider(
            unit,
            slides,
            {
              height,
              legacy: true,
              mark: markFor(id),
              scrollSpeed: experiment.autoScrollSpeed ?? 0,
              width,
            },
            { signal, units }
          )
        );
        return {
          code: 1,
          exp: key,
          msg: `executing make smart slider on experiment ${id}`,
        };
      }),
  };
};
export type LegacyUnits = ReturnType<typeof createLegacyUnits>;
