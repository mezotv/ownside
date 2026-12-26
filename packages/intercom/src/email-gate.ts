import { fieldsOf, textOf } from "@ownside/core/values";
import type { ChatMessage } from "@ownside/widget/chat";

import { roleOf } from "./data.js";
import type { Services } from "./services.js";

/** ID of the question for an email address before the first message. */
export const gatePart = "email-gate";
const emailPattern = /^(?=\S+$).[^@]*@.+\..+$/u;

/** A workspace can ask for an email address before a conversation starts. */
export const createEmailGate = (
  { data, labels, layout, session }: Services,
  draw: () => void,
  identify: (email: string) => Promise<string | undefined>
) => {
  let given: string | undefined;
  let stored = false;
  /** The visitor picked a suggestion, which takes no address along. */
  let picked = false;
  let saving = false;
  let problem: string | undefined;

  const enforced = () =>
    data.features.enforce_upfront_email_collection === true;
  const need = () => {
    const { app, user } = data;
    if (stored || user.anonymous_email) {
      return "user_supplied_email";
    }
    const role = roleOf(user.role);
    if (role !== "visitor" && role !== "lead") {
      return "not_visitor_or_lead";
    }
    if (session.state.identity.email) {
      return "session_email";
    }
    if (given) {
      return "submitted";
    }
    const setting = app.upfront_email_collection_setting;
    return setting === "always" ||
      (setting === "only_outside_of_office_hours" &&
        Boolean(app.office_hours_response))
      ? "required"
      : "not_required";
  };
  /** Why the question is asked or not, in the words of the service. */
  const reason = () => (enforced() ? need() : "flag_off");

  return {
    async answer(value: string) {
      if (saving || !value) {
        return;
      }
      if (!emailPattern.test(value)) {
        problem = labels.invalidEmail;
        draw();
        return;
      }
      problem = undefined;
      if (!picked && layout.name !== "spotlight") {
        // The first message takes the address along.
        given = value;
        draw();
        return;
      }
      saving = true;
      draw();
      problem = await identify(value);
      saving = false;
      stored = problem === undefined;
      draw();
    },
    get email() {
      return given;
    },
    /** Whether the visitor has to give an address before picking a suggestion. */
    holds() {
      picked = reason() === "required";
      return picked;
    },
    /** The question as a message, while it needs an answer. */
    message: (): ChatMessage => ({
      author: "system",
      content: { type: "text", value: labels.emailFirst },
      field: {
        name: "email",
        placeholder: labels.email,
        submitLabel: saving ? labels.loading : labels.submit,
        type: "email",
        ...(problem && { error: problem }),
      },
      id: gatePart,
    }),
    reason,
    get required() {
      // The small field only asks when the workspace enforces it.
      return (layout.name === "spotlight" ? reason() : need()) === "required";
    },
  };
};

/** The reason that the service gives when it refuses an email address. */
export const refusalOf = (value: Parameters<typeof fieldsOf>[0]) => {
  const { errors } = fieldsOf(value);
  return Array.isArray(errors)
    ? (textOf(fieldsOf(errors[0]).message) ?? "")
    : undefined;
};
