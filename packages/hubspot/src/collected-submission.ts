import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  compact,
  fieldsOf,
  isFields,
  isNumber,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { findContact } from "./collected-contact.js";
import type { ContactFields } from "./collected-contact.js";
import { withStandardDate } from "./collected-dates.js";
import { isPayment, isSecret } from "./collected-privacy.js";
import type { CollectedField, CollectedForm } from "./collected-scan.js";

const key = "li_submission";
const longestWait = 3_600_000;
const mostAttempts = 3;

/** Values of a submission that do not come from the form. */
export interface SubmissionContext {
  pageId: Value;
  portalId: number;
  token: string | undefined;
  utk: string;
}

const isSame = (field: CollectedField, contact: ContactFields) =>
  Object.values(contact).some(
    (other) =>
      other !== "text" &&
      other.attributes === field.attributes &&
      other.value === field.value
  );
/** Prepare the answers of a form, unless they are too private or name nobody. */
export const createSubmission = (
  form: CollectedForm,
  { pageId, portalId, token, utk }: SubmissionContext
): Fields | undefined => {
  const wanted = form.fields.filter((field) => !isSecret(field));
  if (wanted.some((field) => isPayment(field))) {
    return undefined;
  }
  const contact = findContact(wanted);
  if (!contact) {
    return undefined;
  }
  const fields = wanted
    .map((field) => withStandardDate(field))
    .filter((field) => !isSame(field, contact));
  return compact({
    contactFields: Object.fromEntries(
      Object.entries(contact).map(([name, field]) => [
        name,
        field === "text" ? {} : { ...field },
      ])
    ),
    fields: fields.map((field) => ({ ...field })),
    formAttributes: {
      action: form.action,
      class: form.className,
      id: form.id,
    },
    formSelectorClasses: form.classes,
    formSelectorId: form.selector,
    pageId,
    pageTitle: document.title,
    pageUrl: location.href,
    portalId,
    token,
    type: "SCRAPED",
    utk,
    version: "collected-forms-embed-js-static-1.5401",
  });
};

/** The message that HubSpot's API expects. */
export const messageOf = ({
  contactFields,
  fields: rawFields,
  formAttributes,
  ...rest
}: Fields) => {
  const fields = listOf(rawFields).map((field) => fieldsOf(field));
  const { action, class: className, id } = fieldsOf(formAttributes);
  const message: Fields = {
    ...rest,
    contactFields: Object.fromEntries(
      Object.entries(fieldsOf(contactFields)).map(([name, field]) => [
        name,
        fieldsOf(field).value,
      ])
    ),
    formValues: Object.fromEntries(
      fields.map(({ label, value }) => [String(label), value])
    ),
    labelToNameMap: Object.fromEntries(
      fields.map(({ label, name }) => [String(label), name])
    ),
  };
  if (id) {
    message.collectedFormId = id;
  }
  if (className) {
    message.collectedFormClasses = className;
  }
  if (action) {
    message.collectedFormAction = action;
  }
  return compact(message);
};

const read = () => parseFields(readStorage("localStorage", key));
const write = (value: Fields | null) =>
  writeStorage("localStorage", key, value && JSON.stringify(value));
/** The submission that waits to be sent. It survives a change of the page. */
export const waitingSubmission = {
  clear: () => write(null),
  countAttempt() {
    const saved = read();
    if (saved) {
      write({
        ...saved,
        submitAttempts: Number(saved.submitAttempts) + 1,
      });
    }
  },
  get() {
    const saved = read();
    const { storedAt, submission, submitAttempts } = saved ?? {};
    if (
      isFields(submission) &&
      isNumber(storedAt) &&
      isNumber(submitAttempts) &&
      Date.now() - storedAt <= longestWait &&
      submitAttempts < mostAttempts
    ) {
      return submission;
    }
    if (saved) {
      write(null);
    }
  },
  save: (submission: Fields) =>
    write({ storedAt: Date.now(), submission, submitAttempts: 0 }),
};
