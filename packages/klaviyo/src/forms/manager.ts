import { readCookie } from "@ownside/core/cookies";
import { whenParsed } from "@ownside/core/page";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  parseValue,
} from "@ownside/core/values";

import { reportMetrics } from "../api.js";
import type { Access } from "../personal/access.js";
import type { Personalizer } from "../personal/personalizer.js";
import { personalize } from "../personal/template.js";
import { readReply } from "../replies.js";
import type { Tracker } from "../tracker.js";
import type { BlockContext } from "./context.js";
import { readCounts } from "./counts.js";
import type { Counts } from "./counts.js";
import { camelize, readForms } from "./data.js";
import type { Form } from "./data.js";
import { loadFonts } from "./fonts.js";
import { FormQueue } from "./form-queue.js";
import { placeholdersOf } from "./frame.js";
import { prepareHistory, readSection } from "./history.js";
import { nextNumber } from "./ids.js";
import { OpenForm } from "./open-form.js";
import { PageWatcher } from "./page.js";
import type { Place } from "./places.js";
import { Preview, takePreviewToken } from "./preview.js";
import type { Draft } from "./preview.js";
import { Reporter } from "./reporter.js";
import { createRuleSets, evaluate } from "./rule-sets.js";
import type { RuleSet } from "./rule-sets.js";
import { nestedController } from "./scope.js";
import { readShopSync } from "./shop-sync.js";
import { createShared } from "./stage.js";
import type { Shared } from "./stage.js";
import { hasStockButton, placeStockButton } from "./stock-button.js";
import { reportUnsupported } from "./unsupported.js";
import type { Unsupported } from "./unsupported.js";

export interface FormsOptions {
  /** Opens an address of your app. Without this function the button only closes the form. */
  openAppLink?: (address: string) => void;
  /** Hears about parts of a form that this package does not know. Defaults to a warning in the console. */
  onUnsupported?: (problem: Unsupported) => void;
  /**
   * Draws custom HTML blocks. Without this function they stay empty, because
   * their code can do anything on your page.
   */
  renderHtml?: BlockContext["renderHtml"];
}

const isOff = () => readCookie("kl_forms_off")?.trim().toLowerCase() === "true";

const readPlace = (headers: Headers): Place => ({
  continent: headers.get("client-geo-continent") ?? undefined,
  country: headers.get("client-geo-country") ?? undefined,
});
const loadPlace = async (signal: AbortSignal) => {
  try {
    const { headers } = await fetch(
      "https://a.klaviyo.com/forms/api/v3/geo-ip",
      { signal }
    );
    return readPlace(headers);
  } catch {
    return { continent: undefined, country: undefined };
  }
};

/** Loads the published forms of the account and shows them when their rules allow it. */
export class FormManager {
  private readonly access: Access;
  private counts: Counts = new Map();
  /** Ends the draft that the preview shows now. */
  private draft: AbortController | undefined;
  /** Every element that got an embedded form, also after the form closed. */
  private readonly embeds = new Map<string, OpenForm[]>();
  private forms = new Map<string, Form>();
  private isReady = false;
  private readonly open = new Map<string, OpenForm>();
  private readonly options: FormsOptions;
  private personalizer: Personalizer | undefined;
  private place: Place = { continent: undefined, country: undefined };
  private preview: Preview | undefined;
  private queue: FormQueue | undefined;
  private requests: string[] = [];
  private senders: Fields = {};
  private sets: RuleSet[] = [];
  private shared: Shared = createShared({ email: false, phone: false });
  private readonly signal: AbortSignal;
  private readonly stockButtons = new Map<string, AbortController>();
  private readonly tracker: Tracker;
  private watcher: PageWatcher | undefined;

  constructor(
    tracker: Tracker,
    access: Access,
    signal: AbortSignal,
    options: FormsOptions
  ) {
    this.tracker = tracker;
    this.access = access;
    this.signal = signal;
    this.options = options;
  }

  start() {
    const { isLocal, owner } = this.tracker;
    if (!owner || isLocal) {
      return;
    }
    const token = takePreviewToken(owner);
    if (!token && isOff()) {
      return;
    }
    whenParsed(this.signal, () => {
      void loadFonts(this.signal, owner);
      if (token) {
        this.startPreview(owner, token);
      } else {
        this.tracker.follow(this.load(owner));
      }
    });
  }

  /** Open a form whose rules wait for the page. Early requests wait for the forms. */
  request(formId: string) {
    if (!this.isReady) {
      this.requests.push(formId);
      return;
    }
    for (const set of this.sets) {
      if (set.form.id === formId) {
        set.done &&= !set.rules.some(([name]) => name === "JS_CUSTOM_TRIGGER");
      }
    }
    this.watcher?.request(formId);
  }

  /** Show the draft of an author in place of the published forms. */
  private startPreview(company: string, token: string) {
    const { signal, tracker } = this;
    this.personalizer = this.access.start(tracker, signal);
    this.preview = new Preview({
      company,
      draw: (draft) => this.drawDraft(company, draft),
      hide: () => this.draft?.abort(),
      refresh: () => {
        for (const form of this.forms.values()) {
          if (form.type === "EMBED") {
            this.showEmbeds(form);
          }
        }
      },
      signal,
      token,
    });
    void this.preview.load();
  }

  private async drawDraft(company: string, { reply, version }: Draft) {
    this.draft?.abort();
    this.draft = nestedController(this.signal);
    this.open.clear();
    this.embeds.clear();
    const { signal } = this.draft;
    const [source] = listOf(reply.fullForms).map(fieldsOf);
    const { forms } = readForms(
      { fullForms: [{ ...source, liveFormVersions: [version] }] },
      {}
    );
    const [form] = forms;
    if (!form) {
      reportUnsupported(reply, [], [], this.options.onUnsupported);
      return false;
    }
    form.isPreview = true;
    this.forms = new Map([[form.id, form]]);
    this.senders = fieldsOf(reply.companySenderSettings);
    this.shared = createShared(readShopSync(fieldsOf(reply.formSettings)));
    this.personalizer?.setMetrics(form.metricId ? [form.metricId] : []);
    const [counts] = await Promise.all([
      readCounts(signal, company, reply),
      this.personalizer?.wait(),
    ]);
    if (signal.aborted) {
      return false;
    }
    this.counts = counts;
    reportUnsupported(reply, forms, [], this.options.onUnsupported);
    if (form.type === "EMBED" && placeholdersOf(form).length === 0) {
      return false;
    }
    return this.show(form.id);
  }

  private async load(company: string) {
    const { signal, tracker } = this;
    let response: Response;
    let text: string;
    try {
      response = await fetch(
        `https://static-forms.klaviyo.com/forms/api/v7/${company}/full-forms`,
        { signal }
      );
      text = await readReply(response);
    } catch {
      return;
    }
    // Klaviyo uses a complete reply whatever its status says.
    const reply = camelize(parseValue(text));
    if (signal.aborted || !isFields(reply)) {
      return;
    }
    const { forms, queue } = readForms(reply, readSection("viewedForms"));
    prepareHistory();
    this.forms = new Map(forms.map((form) => [form.id, form]));
    this.senders = fieldsOf(reply.companySenderSettings);
    this.shared = createShared(readShopSync(fieldsOf(reply.formSettings)));
    this.personalizer = this.access.start(tracker, signal);
    this.personalizer.setMetrics([
      ...new Set(forms.map(({ metricId }) => metricId).filter(isPresent)),
    ]);
    const counting = readCounts(signal, company, reply);
    this.sets = forms.flatMap(createRuleSets);
    reportUnsupported(reply, forms, this.sets, this.options.onUnsupported);
    this.queue = new FormQueue(signal, queue);
    const types = new Set(
      this.sets.flatMap(({ refused, rules }) =>
        [...rules, ...refused].map(([name]) => name)
      )
    );
    this.place = readPlace(response.headers);
    if (types.has("GEO_IP") && !this.place.country) {
      this.place = await loadPlace(signal);
    }
    // A text is filled in once, so the profile must be there before the first form.
    if (text.includes("{{") || text.includes("{%")) {
      await this.personalizer.wait();
    }
    this.counts = await counting;
    if (signal.aborted) {
      return;
    }
    const { place } = this;
    const { identity } = tracker;
    this.watcher = new PageWatcher({ company, identity, place, signal, types });
    this.watcher.start((isNewPage) => this.check(isNewPage));
    this.isReady = true;
    this.check(false);
    for (const formId of this.requests.splice(0)) {
      this.request(formId);
    }
  }

  private check(isNewPage: boolean) {
    const { state } = this.watcher ?? {};
    if (!state) {
      return;
    }
    if (isNewPage) {
      this.queue?.clear();
    }
    if (isNewPage) {
      this.forgetEmbeds();
    }
    for (const set of this.sets) {
      if (this.signal.aborted) {
        return;
      }
      if (evaluate(set, state, isNewPage)) {
        this.fire(set);
      }
      if (set.purpose === "stock") {
        this.updateStockButton(set);
      } else if (set.done && set.form.type === "EMBED") {
        this.showEmbeds(set.form);
      }
    }
  }

  private qualify(form: Form) {
    void new Reporter(this.tracker, this.signal, form).report("qualify", {
      details: { additional_data: { action_type: "Qualify Form" } },
    });
  }

  private fire({ form, purpose }: RuleSet) {
    switch (purpose) {
      case "direct": {
        if (form.allocation < 1) {
          this.qualify(form);
        }
        this.show(form.id);
        break;
      }
      case "qualify": {
        this.qualify(form);
        break;
      }
      case "stock": {
        break;
      }
      case "teaser": {
        if (!this.open.has(form.id)) {
          this.prepare(form).showTeaser(false);
        }
        break;
      }
      default: {
        if (form.type !== "EMBED") {
          this.queue?.add(form.priority, () => this.show(form.id));
        }
      }
    }
  }

  /** The form with its number. A form that is already there stays as it is. */
  private prepare(form: Form) {
    const current = this.open.get(form.id);
    if (current) {
      return current;
    }
    const created = this.create(form);
    this.open.set(form.id, created);
    return created;
  }

  private create(form: Form, embed?: Element) {
    return new OpenForm({
      count: (blockId) => this.counts.get(blockId) ?? 0,
      embed,
      form,
      onClosed: () => this.open.delete(form.id),
      onHidden: () => {
        this.preview?.setClosed();
        if (!embed) {
          this.queue?.release();
        }
      },
      openAppLink: this.options.openAppLink,
      openForm: (formId) => this.show(formId),
      personalize: (html) => this.personalize(form, html),
      place: this.place,
      renderHtml: this.options.renderHtml,
      senders: this.senders,
      shared: this.shared,
      signal: this.draft?.signal ?? this.signal,
      token: () => this.watcher?.state.membership?.tokens.get(form.id),
      tracker: this.tracker,
    });
  }

  /** Fill in what a text says about the visitor, and report whether it worked. */
  private personalize({ isPreview, metricId }: Form, html: string) {
    const { owner } = this.tracker;
    const { problem, text } = personalize(html, {
      event: this.personalizer?.event(metricId) ?? {},
      person: this.personalizer?.profile ?? {},
    });
    if (owner && !isPreview && (problem || text !== html)) {
      void reportMetrics(this.signal, owner, "onsite-personalization", [
        {
          event_details: {
            ...(problem && {
              error_message: problem.message,
              error_name: problem.name,
            }),
            page_url: location.href,
            text: html,
          },
          log_to_metrics_service: false,
          log_to_s3: true,
          log_to_statsd: true,
          metric: problem ? "personalizationError" : "personalizationSuccess",
        },
      ]);
    }
    return text;
  }

  /** A new page can show a form again that was finished on the last one. */
  private forgetEmbeds() {
    for (const [formId, embeds] of this.embeds) {
      this.embeds.set(
        formId,
        embeds.filter(({ isVisible }) => isVisible)
      );
    }
  }

  /** Fill every place that the page has for a form, also places that come later. */
  private showEmbeds(form: Form) {
    const embeds = this.embeds.get(form.id) ?? [];
    this.embeds.set(form.id, embeds);
    for (const place of placeholdersOf(form)) {
      const owner = embeds.find(({ embed }) => embed === place);
      const lost = owner ?? embeds.find(({ embed }) => !embed?.isConnected);
      if (lost?.isLost) {
        lost.restore(place);
      } else if (!owner) {
        const created = this.create(form, place);
        embeds.push(created);
        created.show();
      }
    }
  }

  /** Keep the button of a sold-out product on the page while its rule holds. */
  private updateStockButton({ done, form }: RuleSet) {
    const { signal, stockButtons, tracker } = this;
    if (done && hasStockButton()) {
      return;
    }
    stockButtons.get(form.id)?.abort();
    stockButtons.delete(form.id);
    const button = form.buttons.find(
      ({ type }) => type === "BACK_IN_STOCK_OPEN"
    );
    if (!done || !button) {
      return;
    }
    const scope = nestedController(signal);
    const isPlaced = placeStockButton(button, scope.signal, () => {
      void new Reporter(tracker, signal, form, nextNumber()).report(
        "dynamicButtonBackInStockClicked"
      );
      this.show(form.id);
    });
    if (!isPlaced) {
      scope.abort();
      return;
    }
    stockButtons.set(form.id, scope);
    void new Reporter(tracker, signal, form, nextNumber()).report(
      "dynamicButtonBackInStockPlaced"
    );
  }

  private show(formId: string) {
    const form = this.forms.get(formId);
    if (!form || form.views.length === 0) {
      return false;
    }
    if (form.type === "EMBED") {
      this.showEmbeds(form);
      return true;
    }
    this.prepare(form).show();
    return true;
  }
}
