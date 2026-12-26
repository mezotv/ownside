import { every, later } from "@ownside/core/client";

import type { Customization, SlideChange } from "./campaign-settings.js";
import { SECOND } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import { findAll } from "./elements.js";
import { createHtmlCustomizations } from "./html-customizations.js";
import type { Change } from "./html-customizations.js";
import type { SliderRules } from "./settings.js";

type Styled = Element & ElementCSSInlineStyle;

const isStyled = (element: Element): element is Styled => "style" in element;
/** Take one picture out of the row and put it back at another place. */
const moved = <Item>(items: Item[], from: number, to: number) => {
  const rest = items.toSpliced(from, 1);
  const item = items[from];
  return item === undefined || to < 0 || to > items.length
    ? items
    : rest.toSpliced(to, 0, item);
};

const style = (
  { selectorString, settings = {} }: Customization,
  elements: Styled[]
): Change => ({
  apply() {
    if (Object.keys(settings).length === 0) {
      return;
    }
    debug("Applying CSS to: %s", LEVEL.debug, selectorString);
    for (const [name, { value }] of Object.entries(settings)) {
      for (const element of elements) {
        element.style.setProperty(name, value, "important");
      }
    }
  },
  undo() {
    for (const [name, value] of Object.entries(settings)) {
      for (const element of elements) {
        element.style.setProperty(
          name,
          value.defaultValue || value.defaultVal || ""
        );
      }
    }
  },
});
const removal = (
  { selectorString }: Customization,
  elements: Styled[]
): Change => ({
  apply() {
    debug("Hiding element: %s", LEVEL.debug, selectorString);
    for (const element of elements) {
      element.style.display = "none";
    }
  },
  undo() {
    for (const element of elements) {
      element.style.display = "block";
    }
  },
});

/** Create the changes that a campaign of the page editor can make. */
export const createCustomizations = (
  signal: AbortSignal,
  slider: SliderRules | undefined
) => {
  const htmlChanges = createHtmlCustomizations();
  const originals = new Map<string, ReturnType<SliderRules["images"]>>();

  const changeSlides = (id: string, changes: SlideChange[]) => {
    let images = slider?.images() ?? [];
    originals.set(
      id,
      images.map((image) => ({ ...image }))
    );
    for (const change of changes) {
      if (change.type === "move") {
        images = moved(
          images,
          Math.trunc(Number(change.oldIndex)),
          Math.trunc(Number(change.newIndex))
        );
      } else {
        const { href, order, src } = change;
        images = images.with(order, { ...images[order], href, src });
      }
    }
    for (const [index, image] of images.entries()) {
      slider?.change(image, index);
    }
  };
  /** The slider of a shop can appear until shortly after the page has loaded. */
  const slides = ({ id, slideList = [] }: Customization): Change => ({
    apply() {
      const stop = every(signal, 100, () => {
        if (slider && slider.images().length > 0) {
          stop();
          changeSlides(id, slideList);
        }
      });
      window.addEventListener("load", () => later(signal, SECOND, stop), {
        once: true,
        signal,
      });
    },
    undo() {
      for (const [index, image] of (originals.get(id) ?? []).entries()) {
        slider?.change(image, index);
      }
    },
  });

  return {
    /** The change for a customization, if this kind of change exists. */
    create(customization: Customization, found: Element[]): Change | undefined {
      const elements = found.filter((element) => isStyled(element));
      switch (customization.type) {
        case "css": {
          return style(customization, elements);
        }
        case "remove": {
          return removal(customization, elements);
        }
        case "slide": {
          return slides(customization);
        }
        default: {
          return htmlChanges.create(customization, found);
        }
      }
    },
    undo(customization: Customization) {
      this.create(customization, findAll(customization.selectorString))?.undo();
    },
  };
};
export type Customizations = ReturnType<typeof createCustomizations>;
