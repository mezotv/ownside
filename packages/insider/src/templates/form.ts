import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { SECOND } from "../clock.js";
import { findAll } from "../elements.js";
import { leadingNumber } from "../text.js";
import { createAnswers } from "./answers.js";
import type { Carrier } from "./carrier.js";
import { followCountryCodes } from "./country-codes.js";
import { listOfCoupons } from "./coupons.js";
import {
  ancestorOf,
  delegate,
  idPart,
  joinText,
  setStyle,
  within,
} from "./dom.js";
import { focusableIn } from "./keyboard.js";
import { addMultipleSettings } from "./multiple-settings.js";
import { followOptIns } from "./opt-ins.js";
import { createQuestions, fillDropdowns, valueOf } from "./questions.js";
import type { Question } from "./questions.js";
import type { ShownTemplate, TemplateTools } from "./shown-template.js";
import { createSlides, LEAD_FORM } from "./slides.js";
import { createSubmission } from "./submission.js";
import { createValidation } from "./validation.js";
import { createWheels } from "./wheels.js";

type PageNumber = number | string | undefined;

const submit = '[id*="link-button"].ins-element-link';
const thanks = '[id*="link-thanks-button"].ins-element-link';
const responsive = "#ins-responsive-banner";
const giftDuration = 3500;
/** Products whose templates take the focus and may be larger than the page. */
const dialogs = new Set([
  "shopping-trigger",
  "web-lead-collection",
  "web-social-proof",
]);

/** Run a task at most once a second. The first call runs. */
const throttled = <Values extends unknown[]>(
  life: AbortSignal,
  task: (...values: Values) => void
) => {
  let isWaiting = false;
  return (...values: Values) => {
    if (!isWaiting) {
      task(...values);
      isWaiting = true;
      later(life, SECOND, () => {
        isWaiting = false;
      });
    }
  };
};
const plainNumber = (text: string) => text.replaceAll(/[\s()-]+/gu, "");
/** Insider accepts these numbers. Turkish ones must be complete. */
const isMessagingNumber = (code: string, number: string) =>
  /[+](?:[\d/.]\s?){6,14}\d$/u.test(code + number) &&
  !(code === "+90" && (code + number).length !== 13);

const pageAfterLinear = (question: Question, rating: number): PageNumber => {
  if (rating <= Number(question.rating_less)) {
    return question.rating_less_page;
  }
  return rating >= Number(question.rating_more)
    ? question.rating_more_page
    : "next";
};

const pageOf = (element: Element) =>
  leadingNumber(
    element.closest<HTMLElement>(".ins-slider-page")?.dataset.insiderIndex
  );
/** A date picker must not stay where the field was. */
const leaveDates = () => {
  for (const field of within(document.body, ".ins-survey-datepicker > input")) {
    field.blur();
  }
};

/** Run the pages, the questions and the buttons of a template. */
export const followForm = (
  shown: ShownTemplate,
  tools: TemplateTools,
  carrier: Carrier
) => {
  const { campaign, id, life, wrapper } = shown;
  const { coupons, site } = tools;
  const { bus } = site;
  const { partner, phoneNumbers: phone, wheel } = site.settings;
  const base = `.ins-preview-wrapper-${id}`;
  const slides = createSlides(shown, site);
  const { questions, removeOther } = createQuestions(shown, slides);
  const validation = createValidation(slides, questions, phone);
  const answers = createAnswers(
    {
      exportsAll: partner.est === 1,
      phone,
      questions,
      removeOther,
      slides,
      validation,
    },
    shown
  );
  const submission = createSubmission(shown, tools, {
    answers,
    carrier,
    slides,
  });
  const wheels = createWheels(shown, wheel);
  const isLeadForm = () => slides.productName() === LEAD_FORM;

  /** Get the code for a page that shows one. */
  const requestCoupon = (page?: PageNumber) => {
    const current = slides.index();
    const shows = [current, current + 1, page].some(
      (index) => questions.at(index)?.add_to_coupon
    );
    if (shows) {
      coupons.request({
        id,
        listId: listOfCoupons(id),
        receive({ value }) {
          for (const place of findAll(".ins-survey-coupon-code")) {
            place.textContent = value;
          }
        },
      });
    }
  };
  const goBack = (button: HTMLElement) => {
    const [page] = slides.active();
    const from = Number(page?.getAttribute("ins-prev-page") ?? Number.NaN);
    if (from > -1 && from !== pageOf(button)) {
      slides.goTo(from);
    } else {
      slides.goTo(slides.neighbors.previous);
    }
  };
  const redirect = (page: PageNumber) => {
    if (page === "next" || page === undefined) {
      slides.goTo(slides.neighbors.next);
      return;
    }
    const target = slides.pages()[Number(page)];
    target?.setAttribute("ins-prev-page", String(slides.index()));
    slides.goTo(Number(page));
  };
  const mayMessage = (button: HTMLElement) => {
    const page = ancestorOf(button, ".ins-active-slide");
    if (within(page, `[type="checkbox"]:checked`).length === 0) {
      return false;
    }
    if (
      within(wrapper, ".ins-whatsapp-business-opt-in-container").length === 0
    ) {
      return true;
    }
    const code = joinText(within(wrapper, ".ins-phone-country-code-content i"));
    const field = within(wrapper, ".ins-whatsapp-opt-in-phone-number").at(0);
    return isMessagingNumber(
      plainNumber(code),
      plainNumber(valueOf(field) ?? "")
    );
  };
  const move = (action: string, button: HTMLElement, page: PageNumber) => {
    if (action === "next") {
      slides.goTo(slides.neighbors.next);
    } else if (action === "redirect") {
      redirect(page);
    } else if (action === "prev") {
      goBack(button);
    }
  };
  const act = (action: string, button: HTMLElement, page?: PageNumber) => {
    const delay = Number(button.parentElement?.dataset.submitCloseTimeout) || 0;
    const closes = slides.autoClose !== undefined;
    if (action === "none") {
      return;
    }
    if (action === "lead" || action === "submit") {
      if (action === "submit" || mayMessage(button)) {
        submission.send({
          button,
          closes: action === "submit" || closes,
          delay,
        });
      }
      return;
    }
    move(action, button, page);
    if (action !== "custom") {
      requestCoupon(page);
    }
    if (!submission.isDisabled) {
      submission.send({ button, closes, delay: Number(slides.autoClose) || 0 });
    }
  };

  /** The page that the visitor's answer leads to. */
  const pageForAnswer = (
    question: Question | undefined,
    type: string | undefined,
    target: HTMLElement
  ): PageNumber => {
    const isRadio = type === "single" || type === "linear";
    const [chosen] = isRadio
      ? slides.find('input[type="radio"]:checked')
      : slides.find("select option:checked");
    const isAnswered =
      type === "yes-no" ||
      ((isRadio || type === "dropdown") && chosen !== undefined);
    if (!question?.send_via_answer || !isAnswered) {
      return "next";
    }
    if (type === "linear") {
      return pageAfterLinear(question, Number(idPart(chosen)));
    }
    if (type === "yes-no") {
      const kind =
        target.dataset.answerType ??
        ancestorOf(target, "a")?.dataset.answerType;
      if (!kind) {
        return "next";
      }
      return kind === "positive"
        ? question.positive_text_page
        : question.negative_text_page;
    }
    return questions.optionOf(chosen).redirect_page_index;
  };
  const accept = (action: string, target: HTMLElement, page: PageNumber) => {
    const isPlain = submission.isDisabled;
    if (!isPlain && within(wrapper, ".ins-gift-animation").length > 0) {
      const isChosen =
        within(wrapper, ".ins-responsive-pick-a-gift__gift.selected").length >
        0;
      if (!isChosen) {
        return;
      }
      act("", target, page);
      bus.on<Fields | undefined>(
        life,
        `pick:gift:animation:finished:${id}`,
        (detail) =>
          later(life, Number(detail?.duration) || giftDuration, () =>
            act(action, target, page)
          )
      );
    } else if (isPlain || wheels.isShown || wheels.isResponsive) {
      wheels.spin(() => act(action, target));
    } else {
      act(action, target, page);
    }
    bus.dispatch(`insValidationSuccess${id}`);
  };
  const answer = throttled(
    life,
    (event: Event, link: HTMLElement, isCustom: boolean) => {
      const target = event.target instanceof HTMLElement ? event.target : link;
      const question = questions.current;
      const { type } = questions.byId(question?.id);
      const page = pageForAnswer(question, type, target);
      const action = isCustom
        ? "custom"
        : target.getAttribute("slide-type") ||
          ancestorOf(target, "a")?.getAttribute("slide-type") ||
          (page === "next" ? "next" : "redirect");
      if (action === "prev") {
        act(action, target, page);
        return;
      }
      answers.save(type, target);
      if (validation.hasErrors) {
        if (submission.isDisabled) {
          wheels.spin(() => act(action, target));
        }
        bus.dispatch(`insValidationFailed${id}`);
      } else {
        accept(action, target, page);
      }
    }
  );

  const clickLeadButton = (
    event: Event,
    element: HTMLElement,
    action: string
  ) => {
    if (action === "redirect") {
      if (element.getAttribute("target") === "_blank") {
        submission.close();
      }
      return;
    }
    event.preventDefault();
    if (action === "submitAndSlide") {
      answer(event, element, false);
    } else if (action === "submitAndClose" || action === "submitAndRedirect") {
      answer(event, element, true);
    } else if (action === "close") {
      submission.close();
    }
  };
  delegate(life, "submit", `${base} form`, (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  delegate(life, "click", `${base} ${submit}`, (event, element) => {
    if (submission.isLeaving) {
      return;
    }
    for (const input of within(wrapper, 'input[aria-invalid="true"]')) {
      input.removeAttribute("aria-describedby");
      input.setAttribute("aria-invalid", "false");
    }
    const action = element.parentElement?.dataset.buttonAction;
    if (isLeadForm() && action) {
      clickLeadButton(event, element, action);
    } else if (
      !element.closest(responsive) ||
      element.closest(".ins-submit-button")
    ) {
      answer(event, element, false);
    }
  });
  delegate(
    life,
    "click",
    `${base} ${thanks}`,
    throttled(life, (event: Event, element: HTMLElement) => {
      const target =
        event.target instanceof HTMLElement ? event.target : element;
      act("next", target, "next");
      if (!target.closest(".ins-slider-page")?.nextElementSibling) {
        later(life, SECOND, () => {
          for (const button of within(
            document.body,
            ".ins-scratch-coupon-close-button"
          )) {
            button.click();
          }
        });
      }
    })
  );
  const isDialog = dialogs.has(campaign.pa) && campaign.pl === "all";
  for (const name of ["animationstart", "animationend"]) {
    delegate(life, name, `.ins-notification-content-${id}`, () => {
      if (isDialog) {
        setStyle(wrapper, {
          overflow: name === "animationstart" ? "unset" : "",
        });
      }
    });
  }
  window.addEventListener("scroll", leaveDates, { signal: life });
  document.body.addEventListener("scroll", leaveDates, {
    passive: true,
    signal: life,
  });
  followOptIns(shown, tools, { carrier, phone, slides, validation });

  bus.on(life, `info:campaign:shown:${id}`, () => {
    slides.start();
    followCountryCodes(shown, site);
    fillDropdowns(shown);
    if (campaign.ir) {
      addMultipleSettings(shown, questions.list);
    }
    if (questions.current?.add_to_coupon) {
      requestCoupon(0);
    }
    slides.addAnnouncer();
    const takesFocus =
      isDialog &&
      !campaign.pageSettings?.locationConfig?.showWithOnPage &&
      wrapper.getAttribute("aria-modal") === "true";
    if (takesFocus) {
      focusableIn(wrapper).at(0)?.focus();
    }
  });
};
