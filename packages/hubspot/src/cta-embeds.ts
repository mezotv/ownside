import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import {
  followsContent,
  frameAddress,
  isEmbedded,
  isVariable,
  stylesOf,
} from "./cta-config.js";
import type { CtaPlace } from "./cta-config.js";
import { applyLook, createCtaFrame } from "./cta-frame.js";
import type { CtaFrame, HearMessage } from "./cta-frame.js";
import { whenVisible } from "./cta-page.js";
import type { CtaElements } from "./cta-page.js";

export interface EmbedHost {
  configs: ReadonlyMap<number, Fields>;
  hear: HearMessage;
  place: CtaPlace;
  register: (id: number, frame: CtaFrame) => () => void;
  signal: AbortSignal;
  viewed: (id: number) => void;
}
interface Embed {
  container: HTMLElement;
  remove: () => void;
  /** Apply the look of the account's settings, once they are known. */
  style: (config: Fields) => void;
}
const loaded = "hs-cta-embed__loaded";

/** Show calls to action inside the page, each in a frame. */
export const createEmbeds = (host: EmbedHost) => {
  const { configs, hear, place, register, signal, viewed } = host;
  const embeds = new Map<number, Embed[]>();

  const create = (id: number, container: HTMLElement): Embed => {
    const config = configs.get(id);
    let current = config;
    const styled = Promise.withResolvers<true>();
    const frame = createCtaFrame({
      address: frameAddress(place, id, config),
      container,
      hear(type, payload) {
        const styles = fieldsOf(payload.containerStyles);
        if (
          type === "HS_CTA_STARTED" &&
          isVariable(current) &&
          Object.keys(styles).length > 0
        ) {
          frame.setResizing(followsContent(styles));
          applyLook(frame, container, { containerStyles: styles });
          styled.resolve(true);
        }
        hear(type, payload);
      },
      id,
      isResizing: true,
      label: "Embedded CTA",
      signal,
      srcdoc: textOf(config?.srcdoc),
    });
    const unregister = register(id, frame);
    let isRemoved = false;
    const show = async () => {
      await Promise.all([frame.ready, styled.promise]);
      if (isRemoved) {
        return;
      }
      // The page may show a placeholder until now.
      const placeholders = [...container.children].filter(
        (child) => child !== frame.element
      );
      for (const child of placeholders) {
        child.remove();
      }
      container.classList.add(loaded);
      frame.show();
    };
    void show();
    return {
      container,
      remove() {
        isRemoved = true;
        unregister();
        frame.remove();
        container.classList.remove(loaded);
      },
      style(settings) {
        if (!current || current === config) {
          current = settings;
        }
        frame.setResizing(followsContent(stylesOf(settings)));
        applyLook(frame, container, settings);
        styled.resolve(true);
      },
    };
  };
  const styledEmbeds = new WeakSet<Embed>();
  const applyStyles = () => {
    for (const [id, group] of embeds) {
      const config = configs.get(id);
      if (config && isEmbedded(config)) {
        for (const embed of group.filter((item) => !styledEmbeds.has(item))) {
          styledEmbeds.add(embed);
          embed.style(config);
        }
      }
    }
  };
  const add = (id: number, elements: readonly HTMLElement[]) => {
    embeds.set(id, [
      ...(embeds.get(id) ?? []),
      ...elements.map((element) => create(id, element)),
    ]);
  };
  signal.addEventListener(
    "abort",
    () => {
      for (const { remove } of [...embeds.values()].flat()) {
        remove();
      }
    },
    { once: true }
  );
  return {
    add(elements: CtaElements) {
      for (const [id, group] of elements) {
        add(id, group);
        for (const element of group) {
          whenVisible(element, () => viewed(id), signal);
        }
      }
      applyStyles();
    },
    /** Show a call to action that the page asked for by its ID. */
    addRequested(id: number, elements: readonly HTMLElement[]) {
      add(id, elements);
      applyStyles();
      viewed(id);
    },
    applyStyles,
    removeLost() {
      const lost: HTMLElement[] = [];
      for (const [id, group] of embeds) {
        const kept = group.filter(({ container, remove }) => {
          if (!container.isConnected) {
            remove();
            lost.push(container);
          }
          return container.isConnected;
        });
        if (kept.length > 0) {
          embeds.set(id, kept);
        } else {
          embeds.delete(id);
        }
      }
      return lost;
    },
  };
};
