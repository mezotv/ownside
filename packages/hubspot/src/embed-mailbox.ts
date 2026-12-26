import { quietly } from "@ownside/core/async";
import { parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { emailName } from "./embed-parts.js";
import type { EmbedForm } from "./embed-parts.js";
import { block } from "./embed-shell.js";
import type { EmbedState } from "./embed-state.js";
import type { ViewChild } from "./forms-view.js";
import { request } from "./page-request.js";

const headers = { Accept: "application/json", "Content-Type": "text/plain" };
const remembered = 30;
const known = new Map<string, Fields>();
const remember = (email: string, facts: Fields) => {
  if (known.size > remembered) {
    const [oldest = ""] = known.keys();
    known.delete(oldest);
  }
  known.set(email, facts);
};

export interface MailboxHost {
  endpoint: string;
  form: EmbedForm;
  formId: string;
  lang: string | undefined;
  portalId: string;
  redraw: () => void;
  signal: AbortSignal;
  state: EmbedState;
  text: (key: string, values?: Record<string, string>) => string;
}
/** What HubSpot thinks of an email address, such as that it has a typo. */
export const createMailbox = ({
  endpoint,
  form,
  formId,
  lang,
  portalId,
  redraw,
  signal,
  state,
  text,
}: MailboxHost) => {
  const about = `portalId=${portalId}&formId=${formId}`;
  let facts: Fields = {};
  let last = "";
  let status = "NOT_APPLICABLE";
  let isAsking = false;
  const learn = (next: Fields) => {
    facts = next;
    if (facts.emailShouldResubscribe) {
      status = "SHOWN";
    }
    redraw();
  };
  const check = async (email: string) => {
    const before = known.get(email);
    if (before || !email) {
      learn(before ?? {});
      return;
    }
    learn({});
    const answer = await request({
      body: email,
      headers,
      signal,
      url: `${endpoint}/json-ext?${about}&includeFreemailSuggestions=true`,
    });
    const data = parseFields(answer.text) ?? {};
    remember(email, data);
    if (email === last && !signal.aborted) {
      learn(data);
    }
  };
  const subscribeAgain = async (email: string) => {
    if (!email || isAsking) {
      return;
    }
    isAsking = true;
    const title = encodeURIComponent(document.title);
    const address = encodeURIComponent(location.href);
    const answer = await request({
      body: email,
      headers,
      signal,
      url: `${endpoint}/form-resubscribe?${about}&resub_form_name=${title}&resub_form_address=${address}`,
    });
    isAsking = false;
    if (parseFields(answer.text) && !signal.aborted) {
      learn({});
      status = "SUCCESS";
    }
  };
  const link = (message: string, click: () => void): ViewChild => ({
    ...block(
      "LinkButton",
      { "aria-live": "polite", lang },
      [message],
      "button"
    ),
    // As in the original, a click also submits the form, unless the button disappears.
    on: { click },
  });
  return {
    /** Ask about the address, once the visitor has left its field. */
    follow() {
      const answer = state.answers.get(emailName);
      const email = textOf(answer?.value) ?? "";
      if (
        form.settings.enabledLiveValidation !== false &&
        answer?.isTouched &&
        !answer.isFocused &&
        email !== last
      ) {
        last = email;
        void quietly(check(email));
      }
    },
    get status() {
      return status;
    },
    view(): ViewChild {
      const suggestion = textOf(facts.emailSuggestion);
      if (facts.emailShouldResubscribe) {
        return link(
          text("EMAIL_RESUBSCRIBE_REQUIRED") || "EMAIL_RESUBSCRIBE_REQUIRED",
          () => {
            void quietly(subscribeAgain(last));
          }
        );
      }
      return (
        Boolean(suggestion) &&
        link(
          text("EMAIL_SUGGESTION", { suggestion: suggestion ?? "" }) ||
            "EMAIL_SUGGESTION",
          () => {
            facts = {};
            state.set(emailName, suggestion ?? "", "visitor");
          }
        )
      );
    },
  };
};
