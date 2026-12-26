import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";
import { openModal } from "@ownside/widget/modal";

import { surveyEvent } from "./context.js";
import type { SurveyContext } from "./context.js";
import { directionOf, languageTag } from "./labels.js";
import { image } from "./look.js";
import { pictureUrl } from "./model.js";
import { surveyStyles } from "./styles.js";

/** Invite the visitor to a survey on a page of its own. */
export const showInvitation = (
  signal: AbortSignal,
  raw: Fields,
  { hosts, labels, signals, site }: SurveyContext,
  onClose: () => void
) => {
  const invite = fieldsOf(raw.invite);
  const language = textOf(raw.language) ?? "en";
  const text = labels(language);
  const logo = textOf(raw.logo_path) || textOf(raw.logo_url);
  const url =
    textOf(raw.public_url) ??
    `https://${hosts.surveys}/${textOf(raw.uuid) ?? ""}`;
  const detail: Fields = {
    button: invite.button,
    close: invite.close,
    description: invite.description,
    id: raw.id,
    language: raw.language,
    logoUrl: logo && pictureUrl(logo, hosts.images),
    title: invite.title,
    url,
  };
  const host = createHost({
    dir: directionOf(language),
    id: `survey_invite_${String(raw.id)}`,
    lang: languageTag(language),
    styles: surveyStyles,
  });
  host.element.classList.add("_hj_survey_invite_container");
  const accept = element(
    "a",
    {
      class: "primary",
      href: url,
      rel: "noopener noreferrer",
      target: "_blank",
    },
    textOf(invite.button) ?? text.next
  );
  const decline = element(
    "button",
    { class: "secondary", type: "button" },
    textOf(invite.close) ?? text.declineConsent
  );
  const content = element(
    "div",
    { class: "invitation" },
    logo ? image(pictureUrl(logo, hosts.images), "", "logo") : null,
    element("h2", {}, textOf(invite.title) ?? ""),
    element("p", {}, textOf(invite.description) ?? ""),
    accept,
    decline
  );
  let isOpen = true;
  const modal = openModal(host, content, {
    closeLabel: text.close,
    closeOnBackdrop: true,
    label: textOf(invite.title) ?? text.feedback,
    onDismiss() {
      host.dispose();
      onClose();
    },
  });
  accept.addEventListener("click", () => {
    signals.signal("survey.open", detail);
    modal.dismiss();
  });
  decline.addEventListener("click", modal.dismiss);
  signal.addEventListener(
    "abort",
    () => {
      if (isOpen) {
        isOpen = false;
        modal.dispose();
        host.dispose();
      }
    },
    { once: true }
  );
  window.dispatchEvent(
    new CustomEvent(surveyEvent, {
      detail: {
        event: "surveyInvitationDisplayed",
        insightsUrl: `https://${hosts.insights}/sites/${site.siteId}/surveys/responses/${String(raw.id)}`,
        surveyId: raw.id,
      },
    })
  );
};
