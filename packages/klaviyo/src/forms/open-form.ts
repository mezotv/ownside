import type { Fields } from "@ownside/core/values";
import { compact, fieldsOf, isPresent, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Tracker } from "../tracker.js";
import { isSubmitAction, runAction } from "./actions.js";
import { consentTypesOf, isPhone } from "./consents.js";
import type { BlockContext } from "./context.js";
import type { Action, Block, Form, View } from "./data.js";
import { successView } from "./data.js";
import type { Field } from "./fields.js";
import { collect } from "./fields.js";
import { createFrame } from "./frame.js";
import type { Frame } from "./frame.js";
import {
  recordClose,
  recordDisplay,
  recordTeaserClose,
  recordVersion,
} from "./history.js";
import { nextNumber } from "./ids.js";
import { providerOf } from "./inbox.js";
import { buildStep } from "./layout.js";
import type { Place } from "./places.js";
import { FormProblemError, messages } from "./problem.js";
import { Reporter } from "./reporter.js";
import type { FormEvent, Report } from "./reporter.js";
import { showsAfter, teaserOf } from "./rule-sets.js";
import { nestedController } from "./scope.js";
import { readCoupon, readMessageIds, readWhatsAppId } from "./service.js";
import type { MessageIds } from "./service.js";
import { blocksOf } from "./stage.js";
import type { Game, Memory, PendingCode, Shared, Stage } from "./stage.js";
import { subscribeToStock } from "./stock.js";
import { readSubscription } from "./subscribe.js";
import { createTeaser } from "./teaser.js";
import { describeTracking } from "./tracking-consent.js";
import { forgetEvents, hasHappened, trackVisitor } from "./visitor-events.js";

export interface OpenFormOptions {
  count: BlockContext["count"];
  /** The element of the page that holds an embedded form. */
  embed: Element | undefined;
  form: Form;
  /** Runs once neither the form nor its teaser is on the page. */
  onClosed: () => void;
  /** Runs when the form itself goes away, also when its teaser stays. */
  onHidden: () => void;
  openAppLink: Stage["openAppLink"];
  openForm: (formId: string) => boolean;
  personalize: BlockContext["personalize"];
  place: Place;
  renderHtml: BlockContext["renderHtml"];
  senders: Fields;
  shared: Shared;
  signal: AbortSignal;
  /** The mark of the group that allowed the form. */
  token: () => string | undefined;
  tracker: Tracker;
}

/** Klaviyo counts each of these once per form, although the page hears them all. */
const once = new Set<FormEvent>([
  "close",
  "closeTeaser",
  "embedOpen",
  "open",
  "submit",
  "submitBackInStockForm",
  "viewedStep",
]);
/** Events whose answers later steps can use. */
const remembered = new Set<FormEvent>([
  "redirectedToDeepLink",
  "redirectedToWebUrl",
  "stepSubmit",
  "submit",
  "submitBackInStockForm",
  "submitBackInStockStep",
  "submitOptInCode",
  "subscribedViaSMS",
  "subscribedViaWhatsApp",
]);
const identifiers = ["$age_gated_date_of_birth", "$email", "$phone_number"];
const opensInbox = ({ action }: Block) => action?.type === "REDIRECT_TO_INBOX";
const without = (view: View, hidden: ReadonlySet<string>): View => ({
  ...view,
  columns: view.columns.map((column) => ({
    ...column,
    rows: column.rows.map((row) => row.filter(({ id }) => !hidden.has(id))),
  })),
});

/** One form on the page, with the teaser that can stand in for it. */
export class OpenForm implements Stage {
  embed: Element | undefined;
  readonly form: Form;
  games: Game[] = [];
  readonly memory: Memory = { answers: {}, rank: 2, sent: {} };
  messageIds: MessageIds = {};
  readonly openAppLink: Stage["openAppLink"];
  pendingCode: PendingCode | undefined;
  readonly place: Place;
  readonly senders: Fields;
  readonly shared: Shared;
  readonly signal: AbortSignal;
  readonly tracker: Tracker;
  private body: HTMLElement | undefined;
  private readonly counted = new Set<string>();
  private hasAskedStock = false;
  private hasFailed = false;
  private readonly hidden = new Set<string>();
  private current: View | undefined;
  private fields: Field[] = [];
  private frame: Frame | undefined;
  private isBusy = false;
  private isClosing = false;
  private readonly number = nextNumber();
  private readonly options: OpenFormOptions;
  private readonly reporter: Reporter;
  private stepScope: AbortController | undefined;
  private teaserScope: AbortController | undefined;
  private visibleScope: AbortController | undefined;

  constructor(options: OpenFormOptions) {
    const { embed, form, signal, tracker } = options;
    this.options = options;
    this.embed = embed;
    this.openAppLink = options.openAppLink;
    this.place = options.place;
    this.senders = options.senders;
    this.shared = options.shared;
    this.form = form;
    this.signal = signal;
    this.tracker = tracker;
    [this.current] = form.views;
    this.reporter = new Reporter(tracker, signal, form, this.number);
    if (!form.isPreview) {
      recordVersion(form.id, form.versionId);
    }
  }

  /** The step on the screen. A game can replace the one that the button names. */
  get view() {
    const view = this.current;
    if (!view) {
      throw new Error("The form has no steps");
    }
    const chosen = this.shared.outcomes.get(view.id);
    return this.form.outcomes.find(({ id }) => id === chosen) ?? view;
  }

  get step() {
    return this.current ? this.form.views.indexOf(this.current) + 1 : 0;
  }

  get tracking() {
    const field = this.fields.find(
      ({ block }) => block.type === "MARKETING_TRACKING_CONSENT_CHECKBOX"
    );
    return field && describeTracking(field.block, field.read());
  }

  get isVisible() {
    return this.visibleScope !== undefined;
  }

  /** Whether the page removed the place of a form that is still open. */
  get isLost() {
    return this.visibleScope !== undefined && this.frame?.isConnected === false;
  }

  get isSubmitted() {
    return this.counted.has("submit");
  }

  openForm(formId: string) {
    return this.options.openForm(formId);
  }

  /** Show the form in place of its teaser. */
  show() {
    if (this.signal.aborted || this.visibleScope || !this.current) {
      return;
    }
    this.teaserScope?.abort();
    this.teaserScope = undefined;
    this.hasFailed = false;
    this.isClosing = false;
    this.visibleScope = nestedController(this.signal);
    const { form, tracker } = this;
    if (form.triggers.MAX_DISPLAY_COUNT && !form.isPreview) {
      recordDisplay(form.id);
    }
    if (form.data.kioskMode === true) {
      this.forgetVisitor();
    }
    trackVisitor(tracker, form, "viewed", { channel_type: "WEB" });
    void this.report(form.type === "EMBED" ? "embedOpen" : "open");
    this.reportStep();
    this.prepareMessages();
    const { signal } = this.visibleScope;
    // Forms that open together get their numbers before the first one is drawn.
    queueMicrotask(() => {
      if (!signal.aborted) {
        this.draw(signal);
      }
    });
  }

  /** Show the small button. It returns whether the form has one. */
  showTeaser(hasFocus: boolean) {
    const teaser = teaserOf(this.form);
    if (
      !teaser ||
      this.signal.aborted ||
      this.visibleScope ||
      this.teaserScope
    ) {
      return false;
    }
    const scope = nestedController(this.signal);
    this.teaserScope = scope;
    const { focus } = createTeaser(this.form, teaser, {
      onDismiss: () => {
        scope.abort();
        this.teaserScope = undefined;
        void this.report("closeTeaser");
        if (!this.form.isPreview) {
          recordTeaserClose(this.form.id, this.options.token());
        }
        this.options.onClosed();
      },
      onOpen: () => this.show(),
      signal: scope.signal,
    });
    if (hasFocus) {
      focus();
    }
    return true;
  }

  /** Draw an embedded form again after the page replaced its place. */
  restore(embed: Element) {
    if (this.visibleScope) {
      this.embed = embed;
      this.draw(this.visibleScope.signal);
    }
  }

  /** The page hears of an event at once, and can refuse while it does. */
  async report(event: FormEvent, options: Report = {}) {
    if (this.signal.aborted) {
      return;
    }
    const key = event === "viewedStep" ? `${event}${this.step}` : event;
    const isMeasured =
      options.isMeasured !== false &&
      !(once.has(event) && this.counted.has(key));
    if (isMeasured) {
      this.counted.add(key);
    }
    if (remembered.has(event)) {
      this.rememberContact(options.fields ?? {});
    }
    await this.reporter.report(event, { ...options, isMeasured });
  }

  announce(block: Block) {
    if (this.hasFailed) {
      return;
    }
    const node = [
      ...(this.body?.querySelectorAll<HTMLElement>("[data-action-id]") ?? []),
    ].find(({ dataset }) => dataset.actionId === block.action?.id);
    this.frame?.announce(
      node?.getAttribute("aria-label") ||
        node?.textContent?.trim() ||
        "Form submitted"
    );
  }

  answers({ data }: Block) {
    return collect(this.fields, this.view.metaFields, data.metaFields);
  }

  /** An error replaces the steps until the visitor opens the form again. */
  fail(message = messages.submit) {
    this.hasFailed = true;
    this.stepScope?.abort();
    this.frame?.announce("");
    this.frame?.content.replaceChildren(
      element(
        "div",
        { "aria-live": "polite", class: "failure", role: "status" },
        element("div", {}, message)
      )
    );
  }

  requestStock() {
    const { form, memory, signal, tracker } = this;
    if (this.hasAskedStock) {
      return;
    }
    this.hasAskedStock = true;
    const phone = [...form.views, ...form.outcomes]
      .flatMap(blocksOf)
      .find(isPhone);
    void subscribeToStock(
      signal,
      tracker.owner,
      memory.answers,
      consentTypesOf(phone)
    );
  }

  check(type?: string) {
    const fields = this.fields.filter(
      ({ block }) => !type || block.type === type
    );
    const refused = fields.filter((field) => !field.check());
    this.body
      ?.querySelector<HTMLElement>("[aria-invalid=true]")
      ?.focus({ preventScroll: false });
    if (
      refused.some(({ block, read }) => block.type === "AGE_GATE" && read())
    ) {
      void this.report("failedAgeGate", {
        fields: collect(this.fields, this.view.metaFields),
      });
    }
    return refused.length === 0;
  }

  failCode() {
    this.fields.find(({ block }) => block.type === "OPT_IN_CODE_INPUT")?.fail();
  }

  go(viewId: string) {
    const view = this.form.views.find(({ id }) => id === viewId);
    if (view && !this.isClosing) {
      const isLeavingLast = this.current === successView(this.form);
      this.current = view;
      this.hideInbox();
      if (!isLeavingLast) {
        this.reportStep();
      }
      this.prepareMessages();
      this.drawStep();
      this.body?.focus({ preventScroll: true });
    }
  }

  close({ isMeasured, isSubmit }: { isMeasured: boolean; isSubmit: boolean }) {
    if (this.isClosing || !this.visibleScope) {
      return;
    }
    this.isClosing = true;
    const finish = () => {
      this.stepScope?.abort();
      this.visibleScope?.abort();
      this.visibleScope = undefined;
      this.frame = undefined;
      void this.report("close", { isMeasured });
      if (!this.form.isPreview) {
        recordClose(this.form.id, this.options.token());
      }
      const { $email, $phone_number } = this.memory.answers;
      if ($email || $phone_number) {
        this.requestStock();
      }
      const wantsTeaser =
        !isSubmit &&
        showsAfter(this.form) &&
        this.current !== successView(this.form);
      this.options.onHidden();
      if (!wantsTeaser || !this.showTeaser(true)) {
        this.options.onClosed();
      }
    };
    if (this.frame) {
      this.frame.close(finish);
    } else {
      finish();
    }
  }

  /** A form on a shared device starts afresh for the next visitor. */
  renew() {
    const { current, form } = this;
    if (
      form.data.kioskMode === true &&
      current === form.views[0] &&
      hasHappened(form, "submitted")
    ) {
      this.forgetVisitor();
      this.counted.delete("submit");
      this.memory.sent = {};
      this.memory.rank = 2;
    }
  }

  private forgetVisitor() {
    forgetEvents(this.form);
    this.tracker.clear();
  }

  private rememberContact(fields: Fields) {
    for (const name of identifiers) {
      const value = fields[name];
      if (value) {
        this.memory.sent[name] = value;
      }
    }
  }

  /** Without a letter to find, the button to the inbox has no use. */
  private hideInbox() {
    const buttons = blocksOf(this.view).filter(
      (block) => opensInbox(block) && !this.hidden.has(block.id)
    );
    if (buttons.length === 0) {
      return;
    }
    const { email, listId } = readSubscription(this.shared.subscription);
    const provider = email && providerOf(email);
    const letters = fieldsOf(this.senders.emailSettings);
    if (provider && listId && letters[listId]) {
      return;
    }
    for (const { id } of buttons) {
      this.hidden.add(id);
    }
    void this.report("hideRedirectToInbox", {
      details: compact({
        email_provider: provider,
        list_id: listId,
        user_email: email,
      }),
    });
  }

  private reportStep() {
    void this.report("viewedStep", {
      details: { step_name: this.view.name, step_number: this.step },
    });
  }

  private draw(signal: AbortSignal) {
    this.frame = createFrame(this.form, {
      embed: this.embed,
      number: this.number,
      onDismiss: () => this.close({ isMeasured: true, isSubmit: false }),
      signal,
    });
    this.drawStep();
  }

  private drawStep() {
    const { form, frame, options, tracker, view, visibleScope } = this;
    if (!frame || !visibleScope || this.hasFailed) {
      return;
    }
    this.stepScope?.abort();
    this.stepScope = nestedController(visibleScope.signal);
    this.fields = [];
    this.games = [];
    const step = without(view, this.hidden);
    const { body, extras } = buildStep(form, step, this.number, {
      act: (block, node) => this.act(block, node),
      check: () => this.check(),
      count: options.count,
      coupon: () => this.takeCoupon(view),
      fields: this.fields,
      games: this.games,
      known: tracker.identity.fields,
      personalize: options.personalize,
      place: this.place,
      renderHtml: options.renderHtml,
      signal: this.stepScope.signal,
      theme: frame.theme,
    });
    this.body = body;
    body.addEventListener("submit", (event) => event.preventDefault());
    body.addEventListener("keydown", (event) => this.handleEnter(event));
    for (const extra of extras) {
      extra.addEventListener("click", () => {
        void this.report("klaviyoBranding");
      });
    }
    frame.content.replaceChildren(body, ...extras);
  }

  private async takeCoupon({ id }: View) {
    const { form, memory, shared, signal, tracker } = this;
    try {
      return (
        shared.codes.get(id) ??
        (await readCoupon(signal, tracker.owner, {
          contact: compact({
            ...memory.sent,
            $exchange_id: tracker.identity.exchangeId,
          }),
          versionId: form.versionId,
          viewId: id,
        }))
      );
    } catch (error) {
      if (!signal.aborted) {
        const isBusy =
          error instanceof FormProblemError && error.kind === "busy";
        this.fail(isBusy ? messages.couponBusy : messages.coupon);
      }
    }
  }

  /** Show why a button did not work, and report it. */
  private refuse(error: Error, { listId }: Action) {
    const kind = error instanceof FormProblemError ? error.kind : "other";
    this.fail(kind === "busy" ? messages.busy : messages.submit);
    if (kind === "missing") {
      return;
    }
    if (kind === "blocked") {
      void this.report("requestBlockedByWAF");
      return;
    }
    void this.report(kind === "busy" ? "submitRateLimit" : "errorView", {
      details: {
        error_message: error.message,
        error_name: error instanceof FormProblemError ? "Error" : error.name,
        is_progress_event_error: false,
        list_id: listId ?? null,
      },
    });
  }

  /** Enter sends a step that has one way to do so. */
  private handleEnter(event: KeyboardEvent) {
    const { key, target } = event;
    if (key !== "Enter" || !(target instanceof HTMLInputElement)) {
      return;
    }
    event.preventDefault();
    const buttons = blocksOf(this.view).filter(
      ({ action }) => action && isSubmitAction(action.type)
    );
    const [button] = buttons;
    if (button && buttons.length === 1) {
      this.act(button);
    }
  }

  private act(block: Block, node?: HTMLElement) {
    if (!this.isBusy && !this.isClosing) {
      this.tracker.follow(this.perform(block, node));
    }
  }

  private async perform(block: Block, node?: HTMLElement) {
    if (!block.action) {
      return;
    }
    this.isBusy = true;
    node?.setAttribute("aria-busy", "true");
    try {
      await runAction(this, block, block.action);
    } catch (error) {
      if (!this.signal.aborted) {
        this.refuse(
          error instanceof Error ? error : new Error(String(error)),
          block.action
        );
      }
    } finally {
      this.isBusy = false;
      node?.removeAttribute("aria-busy");
    }
  }

  /** The visitor's tap must open the message at once, so its ID is ready before. */
  private prepareMessages() {
    const actions = blocksOf(this.view)
      .map(({ action }) => action)
      .filter(isPresent);
    const sms = actions.find(({ type }) => type === "SUBSCRIBE_VIA_SMS");
    const load = async (reading: Promise<MessageIds>) => {
      this.messageIds = { ...this.messageIds, ...(await reading) };
    };
    const { form, signal, tracker } = this;
    if (sms) {
      const data: Fields = fieldsOf(sms.data);
      const number = textOf(data.toPhoneNumber) ?? "";
      void load(readMessageIds(tracker, signal, form, number));
    } else if (actions.some(({ type }) => type === "SUBSCRIBE_VIA_WHATSAPP")) {
      void load(readWhatsAppId(tracker, signal, form));
    }
  }
}
