import { parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { accountMarkup } from "@ownside/widget/markup";

import { isPress } from "./cta-button.js";
import { apiAddress } from "./cta-config.js";
import type { CtaPlace } from "./cta-config.js";
import { decorateLinks, linksIn } from "./cta-links.js";
import { elementId, whenVisible } from "./cta-page.js";
import type { CtaElements } from "./cta-page.js";
import { createLinkRecord } from "./link-record.js";
import { request } from "./page-request.js";

export interface InlineHost {
  configs: ReadonlyMap<number, Fields>;
  isHubSpotPage: () => boolean;
  /** A visitor followed a link of the call to action. */
  navigate: (id: number, address: string, isNewTab: boolean) => void;
  /** A visitor pressed a button that opens another call to action. */
  opened: (id: number, from: number) => void;
  place: CtaPlace;
  rendered: () => void;
  replaced: (ids: number[]) => void;
  signal: AbortSignal;
  viewed: (id: number) => void;
}
interface View {
  element: HTMLElement;
  hasView: boolean;
  release: () => void;
}

/** Show calls to action whose HTML becomes a part of the page. */
export const createInlines = (host: InlineHost) => {
  const { configs, place, signal } = host;
  const elements: CtaElements = new Map();
  const views = new Map<number, View[]>();
  const known = new WeakSet<HTMLElement>();
  const markup = new Map<number, string>();
  const record = createLinkRecord();

  const factsOf = (id: number): Fields => {
    const config = configs.get(id);
    return config
      ? {
          audienceId: config.audienceId,
          campaignId: config.campaignGuid,
          containerType: config.containerType,
          pageUrl: place.visit().url,
          portalId: place.portalId,
          webInteractiveContentId: id,
          webInteractiveId: config.webInteractiveId,
        }
      : {};
  };
  const followLinks = (id: number, element: HTMLElement) => {
    const controller = new AbortController();
    for (const link of linksIn([element])) {
      const isNewTab = link.target === "_blank";
      const run = () => {
        if (link.classList.contains("hs-cta-trigger-button")) {
          host.opened(elementId(link), id);
        } else {
          host.navigate(id, link.href, isNewTab);
        }
      };
      const options = { signal: controller.signal };
      link.addEventListener(
        "click",
        (event) => event.preventDefault(),
        options
      );
      link.addEventListener(
        "mouseup",
        (event) => {
          event.preventDefault();
          if (isPress(event)) {
            run();
          }
        },
        options
      );
      link.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            run();
          }
        },
        options
      );
    }
    return () => controller.abort();
  };
  const watch = (id: number, view: View) => {
    const stopLinks = followLinks(id, view.element);
    const stopView = view.hasView
      ? undefined
      : whenVisible(
          view.element,
          () => {
            view.hasView = true;
            host.viewed(id);
          },
          signal
        );
    view.release = () => {
      stopLinks();
      stopView?.();
    };
  };
  const createViews = () => {
    for (const [id, group] of elements) {
      const own = views.get(id) ?? [];
      for (const element of group) {
        if (!known.has(element)) {
          known.add(element);
          element.id = `hs-cta-${id}-${own.length}`;
          const view: View = {
            element,
            hasView: false,
            release: () => {
              // Nothing is watched yet.
            },
          };
          own.push(view);
          watch(id, view);
        }
      }
      views.set(id, own);
      decorateLinks(linksIn(group), factsOf(id), record);
    }
  };
  const render = (id: number, element: HTMLElement, html: string) => {
    const [content] = accountMarkup(html).children;
    element.replaceChildren(...(content?.childNodes ?? []));
    element.dataset.rendered = "true";
    const view = views.get(id)?.find((item) => item.element === element);
    if (view) {
      view.release();
      watch(id, view);
    }
  };
  /** Fill elements whose HTML is known already. */
  const renderKnown = (ids: readonly number[]) => {
    const filled: number[] = [];
    for (const id of ids) {
      const html = markup.get(id);
      const empty = (elements.get(id) ?? []).filter(
        (element) => element.isConnected && element.dataset.rendered !== "true"
      );
      if (html !== undefined && empty.length > 0) {
        for (const element of empty) {
          render(id, element, html);
        }
        decorateLinks(
          linksIn(elements.get(id) ?? []),
          { ...factsOf(id), ...place.analytics() },
          record
        );
        filled.push(id);
      }
    }
    if (filled.length > 0) {
      host.replaced(filled);
    }
  };
  const load = async () => {
    renderKnown([...elements.keys()]);
    const missing = [...elements.keys()].filter((id) => !markup.has(id));
    if (missing.length === 0) {
      return;
    }
    const { status, text } = await request({
      method: "GET",
      signal,
      url: apiAddress(
        place,
        "render/html",
        missing,
        host.isHubSpotPage() ? { isHubspotPage: "true" } : {}
      ),
    });
    const answer =
      status >= 200 && status < 300 ? parseFields(text) : undefined;
    if (!answer || signal.aborted) {
      return;
    }
    host.rendered();
    const ids = Object.keys(answer).map(Number);
    for (const id of ids) {
      markup.set(id, textOf(answer[String(id)]) ?? "");
    }
    renderKnown(ids);
  };
  signal.addEventListener(
    "abort",
    () => {
      record.restore();
      for (const { release } of [...views.values()].flat()) {
        release();
      }
    },
    { once: true }
  );
  return {
    add(found: CtaElements, isLater = false) {
      if (found.size === 0) {
        return;
      }
      for (const [id, group] of found) {
        elements.set(id, [...(elements.get(id) ?? []), ...group]);
      }
      if (isLater) {
        createViews();
      }
      void load();
    },
    createViews,
    /** Let the links carry the visitor, before HubSpot's HTML arrives. */
    decorate() {
      decorateLinks(
        linksIn([...elements.values()].flat()),
        place.analytics(),
        record
      );
    },
    removeLost() {
      const lost: HTMLElement[] = [];
      for (const [id, group] of elements) {
        const kept = group.filter((element) => element.isConnected);
        lost.push(...group.filter((element) => !element.isConnected));
        for (const view of views.get(id) ?? []) {
          if (!view.element.isConnected) {
            view.release();
            known.delete(view.element);
          }
        }
        views.set(
          id,
          (views.get(id) ?? []).filter(({ element }) => element.isConnected)
        );
        if (kept.length > 0) {
          elements.set(id, kept);
        } else {
          elements.delete(id);
        }
      }
      return lost;
    },
  };
};
