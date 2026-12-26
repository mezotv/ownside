import { formCatalog } from "./catalog.js";
import type { FormKit } from "./form-kit.js";
import { formWatcher } from "./form-watcher.js";
import { htmlForms } from "./html-forms.js";
import { hubspotForms } from "./hubspot-forms.js";
import { marketoForms } from "./marketo-forms.js";
import { pageChecks } from "./page-status.js";
import { paperformForms } from "./paperform-forms.js";
import { formPictures } from "./pictures.js";
import type { Pictures } from "./pictures.js";
import type { Runtime } from "./runtime.js";

export interface PageFormOptions {
  /** Send a picture of every new form with its fields covered. Defaults to false. */
  pictures?: boolean;
  /** The part of the page whose forms are recorded. Use `document` for all of them. */
  scope: ParentNode;
}
const noPictures: Pictures = {
  known() {
    // The page does not send pictures.
  },
  sent() {
    // The page does not send pictures.
  },
  watch() {
    // The page does not send pictures.
  },
};

/** Follow all kinds of forms on a page. */
export const pageForms = (
  { diagnostics, signal, trees, visit }: Runtime,
  kit: FormKit,
  { pictures: hasPictures = false, scope }: PageFormOptions
) => {
  const { consent, wire } = visit;
  const { identity, knowledge, matcher, router, submitter } = kit;
  const pictures = hasPictures
    ? formPictures({ consent, diagnostics, knowledge, signal, wire })
    : noPictures;
  const catalog = formCatalog({
    checks: pageChecks(signal),
    diagnostics,
    identity,
    knowledge,
    pictures,
    scope,
    signal,
    trees,
    visit,
  });
  const shared = { router, scope, signal, submitter, trees };
  const html = htmlForms({ ...shared, catalog, diagnostics, identity });
  let marketo: ReturnType<typeof marketoForms> | undefined;
  let watcher: ReturnType<typeof formWatcher> | undefined;

  const start = () => {
    trees.listen(pictures.watch);
    pictures.watch(document);
    html.refresh();
    hubspotForms(shared);
    marketo = marketoForms({ ...shared, identity, matcher });
    marketo.refresh();
    paperformForms(shared);
    const current = formWatcher(trees, signal, {
      changed: catalog.changed,
      opened() {
        html.refresh();
        for (const page of trees.documents()) {
          pictures.watch(page);
        }
        if (current.refresh()) {
          catalog.request();
        }
      },
      scan: catalog.request,
      styled() {
        if (knowledge.linked.length === 1) {
          catalog.request();
        }
      },
      updated: () => marketo?.refresh(),
    });
    current.refresh();
    watcher = current;
  };
  return {
    catalog,
    /** Listen now, or find what has appeared since the last call. */
    refresh() {
      if (watcher) {
        marketo?.refresh();
        html.refresh();
        watcher.refresh();
      } else {
        start();
      }
    },
  };
};
export type PageForms = ReturnType<typeof pageForms>;
