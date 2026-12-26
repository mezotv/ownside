import { later } from "@ownside/core/client";

import type { Site } from "../site.js";
import { leadingNumber } from "../text.js";
import { debounced } from "../triggers.js";
import { create, has, positionOf, setStyle, within } from "./dom.js";
import type { ShownTemplate } from "./shown-template.js";

/** Languages that are written from right to left. */
const rightToLeft = new Set(
  "ar_AR ar_AE ar_DZ ar_EG ar_IQ ar_JO ar_KW ar_LB ar_LY ar_MA ar_OM ar_QA ar_SA ar_SD ar_SY ar_TN ar_YE fa_IR fa_AF ur_PK ur_IN he_IL yi ps_AF ku_TR ku_IR ku_IQ ug_CN sd_IN sd_PK ckb_IQ ckb_IR".split(
    " "
  )
);
export const LEAD_FORM = "RESPONSIVE_LEAD_COLLECTION";
const banner = "RESPONSIVE_BANNER";
const active = "ins-active-slide";
const settle = 250;

declare global {
  interface Window {
    /** Seconds that a template waits before it closes by itself. */
    mobileTriggerTime?: number;
  }
}

const widthOf = (element: Element | undefined) =>
  element ? leadingNumber(getComputedStyle(element).width) || 0 : 0;
const pixels = (value: number) => `${value}px`;

/** The pages of a template, of which one is visible at a time. */
export const createSlides = (
  { id, life, wrapper }: ShownTemplate,
  { bus, rules }: Site
) => {
  const find = (selector: string) => within(wrapper, selector);
  const pages = () => find(".ins-slider-page");
  const container = () => find(".ins-slider-container").at(0);
  const productName = () =>
    find("[data-product-name]").at(0)?.dataset.productName;
  const direction = () => (rightToLeft.has(rules("getLang") ?? "") ? 1 : -1);
  const isGame = () =>
    Boolean(container()?.style.getPropertyValue("--child-count"));
  let followsSize = false;
  const moved: ((page: number) => void)[] = [];

  /** The active page, or all pages if none is active. */
  const activePages = () => {
    const current = find(`.${active}`);
    return current.length > 0 ? current.slice(0, 1) : pages();
  };
  const neighbors = () => {
    const current = Number(activePages()[0]?.dataset.insiderSlide);
    const total = pages().length;
    return {
      next: current + 1 >= total ? current : current + 1,
      previous: Math.max(current - 1, 0),
      total,
    };
  };
  const autoCloseOf = () => {
    const [page] = activePages();
    const element =
      page && productName() !== banner
        ? page
        : find("#ins-responsive-banner").at(0);
    return element?.dataset.autoClose;
  };
  let requested = 0;

  const measure = () => {
    const list = pages();
    const box = container();
    if (!box) {
      return;
    }
    const total =
      list.length * widthOf(find("[data-main-selector=true]").at(0));
    setStyle(box, { width: pixels(total) });
    setStyle(list, { width: pixels(widthOf(box) / list.length) });
    for (const [index, page] of list.entries()) {
      page.id = `ins-slide-page-${index}`;
      page.dataset.insiderSlide = String(index);
      page.dataset.insiderIndex = String(index);
    }
  };
  /** Keep the active page in place after the window changed its size. */
  const align = () => {
    const [page] = find(`.${active}`);
    const box = container();
    if (!page || !box || isGame()) {
      return;
    }
    const width = pages()[0]?.offsetWidth ?? 0;
    const { m41: offset } = new DOMMatrixReadOnly(
      getComputedStyle(box).transform
    );
    if (Math.abs(offset % width) !== 0) {
      setStyle(box, {
        transform: `translate3d(-${positionOf(page) * width}px, 0, 0)`,
      });
    }
  };
  /** Wait until the browser has laid out the page again. */
  const adjust = () => {
    later(life, settle, () => {
      const content = [...wrapper.children].find((child) =>
        has(child, "ins-content-wrapper")
      );
      if (content && getComputedStyle(content).display !== "none") {
        later(life, settle, () => {
          measure();
          align();
        });
      }
    });
  };
  const followSize = () => {
    if (followsSize) {
      return;
    }
    followsSize = true;
    for (const name of ["resize", "orientationchange"]) {
      window.addEventListener(name, adjust, { signal: life });
    }
  };
  const showProgress = (page: number) =>
    setStyle(find(".ins-progress-bar"), {
      width: `${(((page + 1) / neighbors().total) * 100).toFixed(0)}%`,
    });
  const move = (page: number) => {
    const box = container();
    if (!box) {
      return;
    }
    const version = find("[data-version-module-slider]").at(0)?.dataset
      .versionModuleSlider;
    if (version === "2") {
      setStyle(box, {
        "--active-page": page,
        "--page-direction": direction(),
      });
      return;
    }
    const offset = direction() * ((pages()[0]?.offsetWidth ?? 0) * page);
    setStyle(box, { transform: `translate3d(${offset}px, 0, 0)` });
  };
  const closeLater = () => {
    const autoClose = autoCloseOf();
    if (autoClose !== undefined) {
      const delay =
        (Number(autoClose) || 0) + (Number(window.mobileTriggerTime) || 0);
      later(life, delay * 1000, () => bus.dispatch(`closeCampaign-${id}`));
    }
  };
  const announce = (page: number) => {
    const element = pages()[page];
    const [announcer] = find("#ins-accessibility-announcer");
    if (page > 0 && element && announcer && productName() === LEAD_FORM) {
      const name = element.dataset.elementName || `Page ${page + 1}`;
      announcer.textContent = `You are now on: ${name}`;
    }
  };
  const change = debounced(life, 600, () => {
    const page = requested;
    move(page);
    for (const [index, element] of pages().entries()) {
      element.classList.toggle(active, index === page);
    }
    showProgress(page);
    for (const task of moved) {
      task(page);
    }
    closeLater();
    announce(page);
  });
  const slides = {
    active: activePages,
    /** Tell screen readers which page is visible. */
    addAnnouncer() {
      if (
        productName() !== LEAD_FORM ||
        find("#ins-accessibility-announcer").length > 0
      ) {
        return;
      }
      const announcer = create(
        {
          "aria-atomic": "true",
          "aria-live": "polite",
          id: "ins-accessibility-announcer",
          role: "status",
        },
        {
          border: "0",
          clip: "rect(0 0 0 0)",
          "clip-path": "inset(50%)",
          height: "1px",
          margin: "-1px",
          overflow: "hidden",
          padding: "0",
          position: "absolute",
          "white-space": "nowrap",
          width: "1px",
        }
      );
      find("[data-main-selector=true]").at(0)?.append(announcer);
    },
    /** Whether the page closes by itself, and after how many seconds. */
    get autoClose() {
      return autoCloseOf();
    },
    find: (selector: string) =>
      activePages().flatMap((page) => within(page, selector)),
    goTo: (page: number) => {
      requested = page;
      change();
    },
    index: () => positionOf(activePages()[0]),
    get neighbors() {
      return neighbors();
    },
    /** Do something after a page has changed. */
    onMove(task: (page: number) => void) {
      moved.push(task);
    },
    pages,
    productName,
    start() {
      const [slider] = find(".ins-slider:not(.ins-slider-initialized)");
      if (slider && pages().length > 1) {
        measure();
        followSize();
        slider.classList.add("ins-slider-initialized");
        showProgress(0);
        slider.addEventListener(
          "scroll",
          () => {
            slider.scrollLeft = 0;
          },
          { signal: life }
        );
      }
      closeLater();
    },
  };
  bus.on<number | string>(life, `goToPage${id}`, (page) =>
    slides.goTo(Number(page))
  );
  return slides;
};
export type Slides = ReturnType<typeof createSlides>;
