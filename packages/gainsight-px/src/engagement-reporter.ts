import type { Fields, Value } from "@ownside/core/values";
import { isPresent, parseFields } from "@ownside/core/values";

import { DesktopReports } from "./desktop-reports.js";
import type { Engagement, EngagementHost, StepPlace } from "./engagement.js";
import { engagementTypes, publicFacts } from "./engagement.js";
import type { GuideStore } from "./guide-store.js";
import { isSurvey } from "./survey-frame.js";
import { queryOf } from "./text.js";

const orNull = (value: Value) => value || null;

/** A button that the account drew, and what it did. */
export interface PressedButton {
  actions: Value;
  id: string;
}
/** Reports what people see and do in engagements. */
export class EngagementReporter {
  readonly desktop: DesktopReports;
  readonly #host: EngagementHost;
  readonly #store: GuideStore;
  constructor(host: EngagementHost, store: GuideStore) {
    this.#host = host;
    this.desktop = new DesktopReports(host);
    this.#store = store;
  }
  #context(): Fields {
    return { gcx: JSON.stringify(this.#host.globalContext.value) };
  }
  /** A guide that began in another product keeps the visitor of that one. */
  #visitorOf(type: string): Fields {
    const known =
      type === "IN_APP_GUIDE" &&
      this.#host.settings.is("crossProductEngagement")
        ? parseFields(this.#store.get("apt.localCache"))
        : undefined;
    return known ?? this.#host.visitor.facts;
  }
  /** The parameters that name an engagement in every report. */
  facts({ content, fields, origin, type }: Engagement): Fields {
    const { activationType } = fields;
    return {
      ...this.#visitorOf(type),
      acci: fields.accountId,
      at: activationType || "a",
      cl: fields.contentLocale,
      ecoi: orNull(content.id),
      ei: orNull(fields.engagementId),
      ent: engagementTypes.get(type)?.id,
      evi: orNull(fields.matchEventId),
      exi: fields.executionId,
      ext: fields.executionTimestamp,
      ...(activationType === "kc" && origin),
      ...this.#context(),
      ...this.#host.webContext(),
    };
  }
  #get(path: string, parameters: Fields) {
    const { settings, transport } = this.#host;
    transport.send(`${settings.api}/v1/engagement/${path}`, { parameters });
  }
  /** Report progress. For most types, desktop apps get it in another way. */
  #progress(path: string, { type }: Engagement, parameters: Fields) {
    const { desktop } = this;
    if (desktop.isOn && type !== "IN_APP_GUIDE" && !isSurvey(type)) {
      desktop.send(path, desktop.fieldsOf(parameters));
    } else {
      this.#get(path, parameters);
    }
  }
  /** Report a link of a dialog that the app has to open. */
  desktopLink(engagement: Engagement, link: HTMLAnchorElement) {
    const { desktop } = this;
    const parameters = {
      ...this.#clickFacts(engagement),
      ...Object.fromEntries([["ru", link.href]]),
    };
    desktop.send("track/link/click", desktop.fieldsOf(parameters));
    const isClosing = link.target !== "_blank";
    desktop.follow(engagement.type, engagement.id, link.href, isClosing);
  }
  /** The parameters of a click, in the order that tracked links use. */
  #clickFacts({ content, fields, type }: Engagement, step?: StepPlace) {
    return Object.fromEntries([
      ["ei", fields.engagementId],
      ["ecoi", content.id],
      ["ent", engagementTypes.get(type)?.id],
      ["evi", fields.matchEventId],
      ["ett", "ENGAGEMENT_CLICK"],
      ["exi", fields.executionId],
      ["ext", fields.executionTimestamp],
      ["acci", fields.accountId],
      ...(step
        ? [
            ["cosi", step.id],
            ...(isPresent(step.sequence) ? [["cossn", step.sequence]] : []),
          ]
        : []),
      ...Object.entries(this.#context()),
      ...Object.entries(this.#host.visitor.facts),
    ]);
  }
  /** An address that counts a click and then leads to the target. */
  link(engagement: Engagement, target: string, step?: StepPlace) {
    const parameters = {
      ...this.#clickFacts(engagement, step),
      ...Object.fromEntries([
        ["recId", engagement.origin?.recId],
        ["ru", target],
      ]),
    };
    return `${this.#host.settings.api}/v1/engagement/track?${queryOf(parameters)}`;
  }
  click(engagement: Engagement) {
    this.#get("track", {
      ...this.#clickFacts(engagement),
      recId: engagement.origin?.recId,
    });
  }
  /** Report a custom button and what it does. */
  customButton(engagement: Engagement, step: StepPlace, button: PressedButton) {
    const { settings, transport } = this.#host;
    transport.send(`${settings.api}/v1/engagement/track`, {
      isJson: true,
      method: "POST",
      parameters: this.#buttonFacts(engagement, step, button),
    });
  }
  #buttonFacts(
    engagement: Engagement,
    step: StepPlace,
    { actions, id }: PressedButton
  ) {
    return {
      ...this.#clickFacts(engagement, step),
      ...Object.fromEntries([
        ["cei", id],
        ["caet", JSON.stringify(actions)],
      ]),
    };
  }
  /** An address that counts a custom button and then leads to its target. */
  buttonLink(
    engagement: Engagement,
    step: StepPlace,
    button: PressedButton,
    target: string
  ) {
    const parameters = {
      ...this.#buttonFacts(engagement, step, button),
      ...Object.fromEntries([["ru", target]]),
    };
    return `${this.#host.settings.api}/v1/engagement/track?${queryOf(parameters)}`;
  }
  /** Report that an engagement was seen (1) or completed (2). */
  state(engagement: Engagement, state: 1 | 2) {
    const execution = String(engagement.fields.executionId);
    if (this.#store.isReported(execution, "completed")) {
      return;
    }
    if (state === 2) {
      this.#store.report(execution, "completed");
    }
    this.sendState(engagement, state);
  }
  /** Report progress without telling the listeners of the page. */
  progress(engagement: Engagement, state: 1 | 2) {
    const execution = String(engagement.fields.executionId);
    if (this.#store.isReported(execution, "completed")) {
      return;
    }
    if (state === 2) {
      this.#store.report(execution, "completed");
    }
    this.#sendProgress(engagement, state);
  }
  #sendProgress(engagement: Engagement, state: 1 | 2) {
    this.#progress("multistep/track", engagement, {
      ...this.facts(engagement),
      ems: state,
    });
  }
  sendState(engagement: Engagement, state: 1 | 2) {
    this.#sendProgress(engagement, state);
    this.#host.hub.emit(
      "engagementCompleted",
      publicFacts(engagement, "Completed")
    );
  }
  isCompleted({ fields }: Engagement) {
    return this.#store.isReported(String(fields.executionId), "completed");
  }
  /** Report a step once for every time that the engagement runs. */
  step(engagement: Engagement, { id, sequence }: StepPlace) {
    const execution = String(engagement.fields.executionId);
    if (this.#store.isReported(execution, id)) {
      return;
    }
    this.#store.report(execution, id);
    const isStart =
      engagement.type === "IN_APP_GUIDE" && Number(sequence) === 0;
    if (isStart && this.#host.settings.is("clientSideEngagementTracking")) {
      this.progress(engagement, 1);
    }
    this.#progress("multistep/step/track", engagement, {
      ...this.facts(engagement),
      cosi: id,
      cossn: sequence,
    });
    this.#host.hub.emit("engagementViewedStep", {
      ...publicFacts(engagement, "Viewed Step"),
      stepNumber: Number(sequence) + 1,
    });
  }
  snooze(engagement: Engagement, { id, sequence }: StepPlace) {
    this.#get("track/snooze", {
      ...this.facts({ ...engagement, origin: undefined }),
      cosi: id,
      cossn: sequence,
    });
  }
  closed(engagement: Engagement, isCompleted: boolean) {
    this.trackClosed(engagement, isCompleted);
    this.#host.hub.emit("engagementClosed");
  }
  trackClosed(engagement: Engagement, isCompleted: boolean) {
    const { track } = this.#host;
    track.call(this.#host, {
      properties: { engagementId: engagement.id },
      type: isCompleted
        ? "engagementCompletedClosed"
        : "engagementDroppedClosed",
    });
  }
  drawn({ fields, type }: Engagement, area: DOMRect) {
    const { hub } = this.#host;
    for (const name of ["ENGAGEMENT_DRAWN", "engagementDrawn"]) {
      const size = { height: area.height, width: area.width };
      hub.notify(name, type, fields.engagementId, size);
      hub.emit(name, type, fields.engagementId, size);
    }
  }
  /** Tell PX why an engagement was not shown. */
  failed(
    engagement: Engagement,
    type: string,
    message: string,
    details: { stepId?: string | undefined; subTypes?: string[] } = {}
  ) {
    this.fail({
      engagementErrorData: Object.fromEntries([
        ["engagementId", engagement.id],
        ["engagementType", engagement.type],
        ["stepId", details.stepId],
      ]),
      errorSubTypes: details.subTypes,
      errorType: type,
      exceptionDetails: message,
      flowType: "ENGAGEMENT",
    });
  }
  fail(error: Fields) {
    const { settings, transport, visitor } = this.#host;
    transport.send(`${settings.api}/v1/activity/error`, {
      body: {
        ...error,
        aptrinsicId: orNull(visitor.facts.ai),
        sessionId: orNull(visitor.facts.s),
      },
      isJson: true,
      parameters: { p: visitor.product },
    });
  }
}
