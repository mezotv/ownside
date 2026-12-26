const inline = ".hs-web-interactive-inline[data-hubspot-wrapper-cta-id]";
const trigger = "hs-cta-trigger-button";
const embed = "hs-cta-embed";

const wrapperId = (element: HTMLElement) =>
  Number(element.dataset.hubspotWrapperCtaId);
/** The ID in a class such as `hs-cta-embed-123`, or in the attribute of the wrapper. */
export const elementId = (element: HTMLElement) => {
  const suffix = [...element.classList]
    .find(
      (name) =>
        name !== trigger &&
        name !== embed &&
        (name.startsWith(trigger) || name.startsWith(embed))
    )
    ?.split("-")
    .at(-1);
  const id = Number(suffix ?? Number.NaN);
  return Number.isNaN(id) ? wrapperId(element) : id;
};
/** The ID in a link that posts `{type: "HS_DISPLAY_CALL_TO_ACTION", id: 123}`. */
const linkId = (link: HTMLElement) =>
  Number(
    /\([^)]*\bid['"]?\s*:\s*['"]?(?<id>\d+)/u.exec(
      link.getAttribute("href") ?? ""
    )?.groups?.id
  );

export type CtaElements = Map<number, HTMLElement[]>;
const add = (group: CtaElements, id: number, element: HTMLElement) => {
  group.set(id, [...(group.get(id) ?? []), element]);
};

/** Find the elements that the account placed for its calls to action. */
export const createScanner = () => {
  const known = new WeakSet<HTMLElement>();
  let count = 0;
  const select = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].filter(
      (element) => !known.has(element)
    );
  return {
    /** Forget elements that have left the page, so that they may come back. */
    forget(elements: readonly HTMLElement[]) {
      for (const element of elements) {
        known.delete(element);
      }
    },
    /** Later scans leave out what a call to action itself contains. */
    scan(isLater = false) {
      const buttons: CtaElements = new Map();
      const embeds: CtaElements = new Map();
      const inlines: CtaElements = new Map();
      const find = (selector: string) =>
        select(selector).filter(
          (element) => !isLater || !element.parentElement?.closest(inline)
        );
      for (const button of find(`.${trigger}`)) {
        add(buttons, elementId(button), button);
      }
      for (const link of find("a[href*='HS_DISPLAY_CALL_TO_ACTION']")) {
        const id = linkId(link);
        if (id) {
          add(buttons, id, link);
        }
      }
      for (const container of find(`.${embed}`)) {
        add(embeds, elementId(container), container);
      }
      for (const container of find(inline)) {
        const id = wrapperId(container);
        if (id) {
          container.id = `hs-interactive-container-${id}-${count}`;
          add(inlines, id, container);
        }
        count += 1;
      }
      const groups = [buttons, embeds, inlines];
      for (const group of groups) {
        for (const elements of group.values()) {
          for (const element of elements) {
            known.add(element);
          }
        }
      }
      return {
        buttons,
        embeds,
        ids: [...new Set(groups.flatMap((group) => [...group.keys()]))],
        inlines,
      };
    },
  };
};
export type CtaScanner = ReturnType<typeof createScanner>;

/** Run a task once, when half of an element is on the screen. */
export const whenVisible = (
  element: HTMLElement,
  task: () => void,
  signal: AbortSignal
) => {
  const { bottom, top } = element.getBoundingClientRect();
  if (bottom >= 0 && top < window.innerHeight) {
    task();
    return () => {
      // Nothing is watched.
    };
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        observer.disconnect();
        task();
      }
    },
    { threshold: 0.5 }
  );
  observer.observe(element);
  const stop = () => observer.disconnect();
  signal.addEventListener("abort", stop, { once: true });
  return stop;
};
