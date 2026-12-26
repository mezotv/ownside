import { later } from "@ownside/core/client";
import { copyValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { pageLocation, pageReferrer } from "../addresses.js";
import { EVENTS } from "../events.js";
import { FLOW } from "../flow.js";
import { debounced } from "../triggers.js";
import type { Answers } from "./answers.js";
import type { Carrier } from "./carrier.js";
import { ancestorOf, delegate, has, within } from "./dom.js";
import { isEmptyAddress, openAddress, scrollToElement } from "./links.js";
import { readDisclaimer } from "./opt-ins.js";
import { valueOf } from "./questions.js";
import type { ShownTemplate, TemplateTools } from "./shown-template.js";
import type { Slides } from "./slides.js";

export interface Submission {
  /** The element that the visitor clicked. */
  button: HTMLElement;
  /** Close the template after the form is saved. */
  closes: boolean;
  /** Seconds to wait before the template closes. */
  delay: number;
}
interface PendingForm extends Submission {
  data: Fields;
}

interface SubmissionState {
  follows: boolean;
  /** The clicks of the button do not count while the page leaves. */
  isLeaving: boolean;
  latest: PendingForm | undefined;
  saved: Fields | undefined;
  sentEvent: boolean;
}

const lastPart = (element: Element | undefined) =>
  element?.id.split("-").at(-1);
/** The website, also when Insider runs in a frame of it. */
const pageAddress = () =>
  window === window.parent ? pageLocation() : pageReferrer();

/** Follow the link or scroll to the element that the button names. */
const goOn = (button: HTMLElement) => {
  const address = button.getAttribute("href") ?? "";
  if (!isEmptyAddress(address) && !button.getAttribute("target")) {
    openAddress(address, false);
    return;
  }
  scrollToElement(
    button.closest<HTMLElement>('div[id*="button"]')?.dataset.scrollElement
  );
};

/** Send what the visitor entered to Insider. */
export const createSubmission = (
  shown: ShownTemplate,
  tools: TemplateTools,
  form: { answers: Answers; carrier: Carrier; slides: Slides }
) => {
  const { campaign, id, life, wrapper } = shown;
  const { coupons, parts, site } = tools;
  const { answers, carrier, slides } = form;
  const { bus, device, flow, settings, signal, visitor } = site;
  const partner = settings.partner.pName;
  const optIn =
    settings.campaignBuilders[parts.campaigns.builderOf(id) ?? ""]?.os;
  const isSurvey = () =>
    within(wrapper, "#ins-survey-questionnaire").length > 0;
  const hasManyPages = () => slides.pages().length > 2;
  const formBox = () =>
    within(wrapper, '[id*="ins-question-group-form"]').at(0);
  const state: SubmissionState = {
    follows: false,
    isLeaving: false,
    latest: undefined,
    saved: undefined,
    sentEvent: false,
  };

  const close = () => {
    for (const element of within(wrapper, ".ins-element-close-button")) {
      element.click();
    }
  };
  const finishButton = (button: HTMLElement) => {
    const box = ancestorOf(button, ".ins-adaptive-button-container");
    const [link] = within(box, "a,div[id^=link-button]");
    const inNewTab = link?.getAttribute("target") === "_blank";
    const action = box?.dataset.buttonAction;
    if (action === "submitAndRedirect" && link) {
      state.isLeaving = true;
      link.click();
      openAddress(link.getAttribute("href") ?? "", inNewTab);
    }
    if (
      action === "submitAndClose" ||
      (action === "submitAndRedirect" && inNewTab)
    ) {
      close();
    }
  };
  const save = (
    { button, closes, data, delay }: PendingForm,
    keeps = false
  ) => {
    const sent = copyValue(data);
    carrier.postTwice(`v2/form/save-questionnaire/${partner}`, sent, () => {
      bus.dispatch("carrier:request:save-questionnaire", data);
      finishButton(button);
      if (closes) {
        later(signal, delay * 1000, () => {
          close();
          later(signal, 300, () => goOn(button));
        });
      }
      if (!(keeps && hasManyPages())) {
        answers.reset();
      }
    });
    if (hasManyPages() || isSurvey()) {
      data.old_uid = visitor.id;
    }
  };
  const sendAttributes = () => {
    const attributes = answers.attributes();
    if (Object.keys(attributes).length > 0) {
      parts.sendAttributes(attributes);
    }
  };

  /** Report a form with several pages once, when the visitor is done with it. */
  const sendEvent = (isLeaving = false) => {
    if (state.sentEvent || !state.saved) {
      return;
    }
    state.sentEvent = true;
    const number = Number(id.replace(/^c/u, ""));
    const send = isLeaving ? carrier.leave : carrier.postTwice.bind(carrier);
    send("v2/contact/ucd/insert-leads-event", {
      camp_type: 0,
      campaign_id: number,
      form_data: state.saved.form_data,
      insider_id: visitor.id,
      partner,
      variant_id: number,
    });
  };
  const followPages = () => {
    if (state.follows || !hasManyPages()) {
      return;
    }
    state.follows = true;
    bus.on(life, `send:closed:campaign:event:log:${id}`, () => sendEvent());
    const check = debounced(life, 500, () => {
      if (has(slides.pages().at(-1), "ins-active-slide")) {
        sendEvent();
      }
    });
    delegate(
      life,
      "transitionend",
      `.ins-preview-wrapper-${id} .ins-slider-container`,
      check
    );
    window.addEventListener("pagehide", () => sendEvent(true), {
      signal: life,
    });
  };
  bus.on<Value>(life, EVENTS.submitForm + id, (user) => {
    const { latest } = state;
    if (latest) {
      latest.data.uid = user || parts.leadId() || visitor.id;
      sendAttributes();
      save(latest, true);
      state.saved = latest.data;
    }
  });

  const agree = (element: Element | undefined, option: Fields) => {
    const part = lastPart(element) ?? "";
    answers.add({
      id: part,
      options: [{ ...option, id: part }],
      questionId: part,
      type: "text",
    });
  };
  /** Add the consent that the visitor gives by sending the form. */
  const addDisclaimers = () => {
    const { byText, isChecked, tracksPixels } = readDisclaimer(wrapper);
    const text = within(wrapper, ".ins-disclaimer-text").at(slides.index());
    if (byText && text) {
      agree(text, {
        inputType: "none",
        text: settings.partner.est === 1 ? "true" : text.textContent.trim(),
        type: "disclaimer",
      });
    }
    if (tracksPixels && (byText || isChecked)) {
      agree(byText ? text : within(wrapper, ".ins-disclaimer-optin").at(0), {
        inputType: "pixel-tracking-opt-in",
        text: "true",
        type: "checkbox",
      });
    }
  };
  const couponAction = (email: string): Fields => {
    const box = formBox();
    const mails =
      box?.dataset.coupon === "send-mail" &&
      document.querySelector('input[type="email"]') !== null;
    return {
      coupon_code: mails ? (coupons.stored(id) ?? null) : "",
      email,
      type: mails ? "send-mail" : "none",
    };
  };
  return {
    close,
    /** Whether the template only shows the form and collects nothing. */
    get isDisabled() {
      return has(formBox(), "ins-disable-collect-email");
    },
    get isLeaving() {
      return state.isLeaving;
    },
    send(submission: Submission) {
      if (answers.all().length === 0) {
        return;
      }
      const field = within(formBox(), 'input[type="email"]').at(0);
      const email = (valueOf(field) ?? "").toLowerCase();
      const current = flow.current ?? FLOW.marketing;
      const pending: PendingForm = {
        ...submission,
        data: {
          campaign_id: id,
          coupon_action: couponAction(email),
          cud: settings.partner.cud,
          flow: current,
          form_data: answers.all(),
          is_frameless: true,
          old_uid: state.latest?.data.old_uid || (isSurvey() ? visitor.id : ""),
          partner_doie: settings.partner.doie,
          personalization_idoie: optIn?.idoie,
          platform: device.platform,
          source: pageAddress(),
          uid: visitor.id,
        },
      };
      bus.dispatch(`form:validation:control:${id}`);
      const isPrevented =
        within(wrapper, '[data-prevent-unification-request="true"]').length > 0;
      if (optIn?.sutd && !isPrevented) {
        state.latest = pending;
        followPages();
        addDisclaimers();
        bus.dispatch(EVENTS.leadData, {
          campaignId: campaign.id,
          email,
          formData: answers.all(),
          isTemplateMultiPage: hasManyPages(),
        });
      } else {
        save(pending);
        sendAttributes();
      }
    },
  };
};
export type FormSubmission = ReturnType<typeof createSubmission>;
