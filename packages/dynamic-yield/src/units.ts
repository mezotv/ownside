import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";
import { whenParsed } from "@ownside/core/page";
import { fieldsOf, isText, listOf, parseFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { boxOf, closestTo, findAllIn, findIn, parentOf } from "./elements.js";
import { decodeText } from "./parameters.js";
import type { Attribution, Reports } from "./reports.js";
import type { Runtime } from "./runtime.js";
import { createVisibility } from "./visibility.js";

export interface Mark extends Attribution {
  experiment: number;
  /** Place of the variation in a list or slider. */
  index?: number | undefined;
  variation: Value;
  version: string | null;
}

const smartUnits = ".dy_unit,.dy-unit,.dyunit";
const clickGap = 400;
const leastHeight = 10;

const isCampaign = (element: Element) =>
  memberOf(element, "classList").value.includes("dy_smart_object");
/** Whether a unit of the page itself is large enough to count. */
const hasContent = (element: HTMLElement) => {
  const { height, top } = boxOf(element);
  return (
    top + scrollY >= 0 &&
    (height > leastHeight ||
      (height === 0 &&
        findAllIn(element, "*").some(
          (item) =>
            item instanceof HTMLElement &&
            item.offsetWidth > 0 &&
            item.offsetHeight > leastHeight
        )))
  );
};
const setAttributes = (element: Element, attributes: Record<string, Value>) => {
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) {
      element.setAttribute(name, String(value));
    }
  }
};
/** The class that names a kind of unit in reports. */
const unitClass = (element: HTMLElement) => {
  const names = memberOf(element, "classList");
  for (const name of names) {
    if (["dy_unit", "dy-unit", "dyunit"].includes(name)) {
      return "dy_unit";
    }
    if (name.startsWith("dy") && !name.includes("dy_smart")) {
      return name;
    }
  }
  return names.value;
};
/** What a unit without an id is called: its own class without the prefix. */
const ownName = (element: HTMLElement) =>
  [...memberOf(element, "classList")]
    .find((name) => /^dy[_-]./u.test(name) && name !== "dy_unit")
    ?.slice(3) ?? "";
const unitName = (element: HTMLElement) => {
  const id = element.dataset.adid;
  const box = boxOf(element);
  return `${unitClass(element)}|${id || `${box.width}x${box.height}`}`;
};
const slotOf = (target: EventTarget | null, end: Element) => {
  const slot =
    target instanceof Element ? closestTo(target, "[dy-rcom-slot-info]") : null;
  const text =
    slot && slot !== end && end.contains(slot)
      ? slot.getAttribute("dy-rcom-slot-info")
      : null;
  return text ? decodeText(text) : undefined;
};

const reactionOf = (element: HTMLElement, type: "c" | "ri") => {
  const experiment = Number(element.dataset.dyExpId);
  const variation = Number(element.dataset.dyVarId);
  const index = element.dataset.dyVarIdx;
  const slot = {
    attributionProps: {
      method: element.dataset.dyAttMethod,
      sesLoadSeq: element.dataset.dyAttSeq,
    },
    expId: experiment,
    type,
    variationIds: [index ? { id: variation, idx: Number(index) } : variation],
    versionDataStr: element.dataset.dyVerData,
  };
  return experiment && variation ? slot : undefined;
};
const hasAddress = (link: HTMLAnchorElement) =>
  !["", "#", null].includes(link.getAttribute("href"));
const closestAround = (element: Element) => {
  const parent = parentOf(element);
  return parent && closestTo(parent, ".dyMonitor");
};
/** The numbered part of a unit that a click hit and the link that belongs to it. */
const partOf = (target: EventTarget | null) => {
  const part =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-dysub]")
      : null;
  if (!part) {
    return { address: "", position: "" };
  }
  const inside = findAllIn(part, "a").filter(
    (link) => link instanceof HTMLAnchorElement
  );
  const around = part.closest("a");
  const links = inside.length || !around ? inside : [around];
  const link =
    part instanceof HTMLAnchorElement && hasAddress(part)
      ? part
      : links.find(hasAddress);
  return { address: link?.href ?? "", position: part.dataset.dysub ?? "" };
};

const numberParts = (element: HTMLElement, selector: string) => {
  const parts = element.querySelectorAll<HTMLElement>(selector);
  for (const [index, part] of parts.entries()) {
    part.dataset.dysub = String(index + 1);
  }
};

/** Watch campaign units: when visitors see them and when they click them. */
export const createUnits = (
  runtime: Runtime,
  reports: Reports,
  strategyOf: (widget: string) => Value
) => {
  const { signal, state } = runtime;
  const watch = createVisibility(signal);
  const known = new WeakSet<Element>();
  let started = false;
  let isPageReported = false;
  let lastClick: { element: HTMLElement; time: number } | undefined;
  let hovered: HTMLElement | undefined;

  const onSeen = (element: HTMLElement) => {
    const report = reactionOf(element, "ri");
    if (report) {
      reports.reaction(report);
    }
  };
  /** Report the units that the page itself has, visible or not. */
  const reportShown = (elements: Iterable<HTMLElement>) => {
    const names = [...elements]
      .filter((element) => !isCampaign(element))
      .map(unitName);
    if (names.length) {
      reports.reportUnits(names);
    }
  };

  const reportClick = (
    element: HTMLElement,
    { right, target }: { right: boolean; target: EventTarget | null }
  ) => {
    const now = Date.now();
    if (
      element.dataset.dyNoClick === "true" ||
      (lastClick?.element === element && now - lastClick.time < clickGap)
    ) {
      return;
    }
    lastClick = { element, time: now };
    const slot = slotOf(target, element);
    const strategy = slot
      ? strategyOf(String(parseFields(slot)?.wId))
      : undefined;
    reports.reportClick({
      ...partOf(target),
      right,
      strategy,
      unit: unitName(element),
    });
    const report = reactionOf(element, "c");
    if (report) {
      reports.reaction({ ...report, rcomInfo: slot, strategy });
    }
  };

  /** Selectors of units that the server names for this section. */
  const configured = () => {
    const here = location.href
      .replace(/^(?:.+?:)?\/\//u, "")
      .replace(/\/$/u, "");
    const byAddress = listOf(state.adUrlSelectors)
      .map((item) => fieldsOf(item))
      .filter(({ url, urlMatchType }) => {
        const address = String(url ?? "")
          .replace(/^(?:.+?:)?\/\//u, "")
          .replace(/\/$/u, "");
        return urlMatchType === "start"
          ? here.startsWith(address)
          : urlMatchType === "ex" && here === address;
      });
    return [
      ...byAddress,
      ...listOf(state.adSelectors).map((item) => fieldsOf(item)),
    ];
  };
  type Add = (element: HTMLElement, id: string, ...names: string[]) => void;
  const collectConfigured = (root: ParentNode, add: Add) => {
    for (const { aSelector, selector, slot, type } of configured()) {
      if (!isText(selector)) {
        continue;
      }
      try {
        for (const element of root.querySelectorAll<HTMLElement>(selector)) {
          if (type === "dycontent" && !known.has(element)) {
            element.dataset.dyContent = String(slot);
            numberParts(element, String(aSelector || "a"));
          }
          add(element, String(slot), String(type));
        }
      } catch (error) {
        runtime.hooks.onError?.("unit selector", String(error));
      }
    }
  };
  const collect = (root: ParentNode) => {
    const found: HTMLElement[] = [];
    const add: Add = (element, id, ...names) => {
      if (!known.has(element)) {
        known.add(element);
        memberOf(element, "classList").add(...names, "dyMonitor");
        element.dataset.adid = id;
        found.push(element);
      }
    };
    collectConfigured(root, add);
    for (const element of root.querySelectorAll<HTMLElement>(smartUnits)) {
      const outer = closestAround(element);
      if (
        isCampaign(element) ||
        (hasContent(element) &&
          !(outer && !isCampaign(outer)) &&
          !findIn(element, ".dyMonitor"))
      ) {
        add(element, memberOf(element, "id") || ownName(element), "dyother");
      }
    }
    for (const element of root.querySelectorAll<HTMLElement>(
      "[data-dy-unit]"
    )) {
      const id = element.dataset.dyUnit;
      const kind = element.dataset.dyType || "other";
      if (id && (isCampaign(element) || hasContent(element))) {
        if (kind === "content") {
          numberParts(element, "[data-dy-subunit]");
        }
        add(element, id, "dy_unit", `dy${kind.toLowerCase()}`);
      }
    }
    return found;
  };
  const leave = () => {
    hovered = undefined;
  };
  /** Clicks inside a frame are not visible: the window losing focus tells. */
  const followFrames = (element: HTMLElement) => {
    const enter = () => {
      hovered = element;
    };
    for (const frame of findAllIn(element, "iframe")) {
      frame.addEventListener("mouseover", enter, { signal });
      frame.addEventListener("mouseout", leave, { signal });
    }
  };

  /** Find new units and start to watch them. */
  const scan = (root: ParentNode = document) => {
    const found = collect(root);
    for (const element of found) {
      const id = element.dataset.adid ?? "";
      const parts = id.split("|");
      const top = Math.round(boxOf(element).top + scrollY);
      if (parts.length === 1) {
        element.dataset.adid = `${id}||${top}|||`;
      } else if (parts.length === 2) {
        element.dataset.adid = `${id}|${top}|||`;
      }
      element.addEventListener(
        "mousedown",
        (event) =>
          reportClick(element, {
            right: event.button === 2,
            target: event.target,
          }),
        { signal }
      );
      followFrames(element);
      watch(element, onSeen);
    }
    if (isPageReported) {
      reportShown(found);
    }
  };

  return {
    mark(element: Element, mark: Mark, quiet = false) {
      setAttributes(element, {
        "data-dy-att-method": mark.method,
        "data-dy-att-seq": mark.sesLoadSeq,
        "data-dy-exp-id": mark.experiment,
        "data-dy-var-id": mark.variation,
        "data-dy-var-idx": mark.index,
        "data-dy-ver-data": mark.version,
      });
      if (started && !quiet) {
        scan();
      }
    },
    scan,
    start() {
      started = true;
      scan();
      whenParsed(signal, () => {
        later(signal, 1000, () => {
          scan();
          reportShown(document.querySelectorAll<HTMLElement>(".dyMonitor"));
          isPageReported = true;
        });
      });
      window.addEventListener(
        "blur",
        () => {
          if (hovered) {
            reportClick(hovered, { right: false, target: null });
          }
        },
        { signal }
      );
    },
    watch,
    /** Report the slides that visitors click. */
    watchSlides(root: HTMLElement, stage: HTMLElement) {
      stage.addEventListener(
        "dyexpuclick",
        (event) => {
          const [slide] =
            event instanceof CustomEvent ? listOf(event.detail) : [];
          const { id, idx } = fieldsOf(slide);
          const { dyAttMethod, dyAttSeq, dyExpId, dyVerData } = root.dataset;
          reports.reaction({
            attributionProps: { method: dyAttMethod, sesLoadSeq: dyAttSeq },
            // The original reports the texts of the attributes here.
            expId: dyExpId,
            type: "c",
            variationIds: [{ id, idx }],
            versionDataStr: dyVerData,
          });
        },
        { signal }
      );
    },
  };
};
export type Units = ReturnType<typeof createUnits>;
