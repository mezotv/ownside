import type { Fields } from "@ownside/core/values";
import { compact, fieldsOf, textOf } from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import type { Agreement, Channel, ConsentTypes } from "./consents.js";
import { agree, describePhoneConsents } from "./consents.js";
import type { Action, Form, View } from "./data.js";
import { finalView, reachableViews, reachFrom } from "./reach.js";
import type { VisitorEvent } from "./visitor-events.js";
import { hasHappened, nestEvent, relate } from "./visitor-events.js";

/** Answers that steer the consent. They never become profile fields. */
const steering = new Set([
  "opt_in_code",
  "opt_in_promotional_email",
  "opt_in_promotional_sms",
  "opt_in_promotional_whatsapp",
  "sms_consent",
  "whatsapp_consent",
]);
const sources = ["$source", "source", "Source"];

export const profileFields = (answers: Fields): Fields =>
  Object.fromEntries(
    Object.entries(answers).filter(([name]) => !steering.has(name))
  );

/** Which events the subscription completes. Longer forms submit first and complete later. */
export const eventsFor = (
  form: Form,
  view: View,
  viewId: string | undefined
): VisitorEvent[] =>
  reachableViews(form).size <= 2 ||
  reachFrom(form, view).size === 1 ||
  viewId === finalView(form)?.id
    ? ["submitted", "completed"]
    : ["submitted"];

const listOfForm = (listId: string | undefined) =>
  listId ? { list: { data: { id: listId, type: "list" } } } : {};

/** Several sources can be there, and the last one counts. */
const takeSource = (fields: Fields) => {
  let source: string | undefined;
  for (const name of sources) {
    const value = fields[name];
    if (value) {
      source = Array.isArray(value) ? value.join(", ") : String(value);
      Reflect.deleteProperty(fields, name);
    }
  }
  return source;
};

/** Say where a sign-up in a Shopify store came from. */
const describeServices = (): Fields => {
  const host: Window & { Shopify?: { shop?: string } } = window;
  return host.Shopify?.shop
    ? { services: JSON.stringify({ shopify: { source: "form" } }) }
    : {};
};

export interface Submission {
  answers: Fields;
  /** The channels that this request is about. Defaults to all. */
  channels?: readonly (Channel | "email")[];
  /** Whether the step asks for consent to write to the phone number. */
  hasPhoneConsent: boolean;
  events: readonly VisitorEvent[];
  form: Form;
  isPromotion: boolean;
  listId: string | undefined;
  /** Ask Klaviyo to send a code to the phone. */
  needsCode: boolean;
  /** The step that a game chose in place of the last one. */
  result: Fields;
  /** The contact that earlier steps sent. */
  sent: Fields;
  /** What the visitor allows to measure in emails, when the form asks. */
  tracking: Fields | undefined;
  types: ConsentTypes;
}

const describeEmail = (answers: Fields, tracking: Fields | undefined) => {
  if (tracking) {
    return tracking;
  }
  const consent: Agreement = agree(["marketing"]);
  return answers.opt_in_promotional_email === "false" ? undefined : consent;
};

const describeConsents = (
  submission: Submission,
  email: string | undefined,
  phone: string | undefined
) => {
  const { answers, channels, isPromotion, tracking, types } = submission;
  const has = (channel: Channel | "email") =>
    !channels || channels.includes(channel);
  const own = describePhoneConsents(types, answers, isPromotion);
  const isReachable = phone !== undefined || isPromotion;
  return compact({
    email: email && has("email") ? describeEmail(answers, tracking) : undefined,
    sms: isReachable && has("sms") ? own.sms : undefined,
    whatsapp: isReachable && has("whatsapp") ? own.whatsapp : undefined,
  });
};

/** Describe who subscribes to what. */
export const describeSubscription = (
  tracker: Tracker,
  submission: Submission
): Fields => {
  const { answers, events, form, isPromotion, listId, needsCode, sent } =
    submission;
  const others: Fields = { ...profileFields(answers), ...describeServices() };
  const email = textOf(others.$email) ?? textOf(others.email);
  for (const name of ["$email", "email"]) {
    Reflect.deleteProperty(others, name);
  }
  let phone: string | undefined;
  if (submission.hasPhoneConsent) {
    phone = textOf(others.$phone_number);
    Reflect.deleteProperty(others, "$phone_number");
  }
  Object.assign(others, sent);
  const source = takeSource(others);
  if (isPromotion) {
    phone = textOf(others.$phone_number) ?? phone;
    Reflect.deleteProperty(others, "$phone_number");
  }
  const contact = {
    email: textOf(answers.$email) ?? textOf(sent.$email),
    phone: textOf(answers.$phone_number) ?? textOf(sent.$phone_number),
  };
  return {
    data: {
      attributes: {
        ...(events.length > 0 && {
          events: {
            data: events.map((kind) =>
              nestEvent(
                tracker,
                form,
                kind,
                contact,
                kind === "completed" ? submission.result : {}
              )
            ),
          },
        }),
        ...(source && { custom_source: source }),
        profile: {
          data: {
            attributes: {
              ...compact({
                email,
                phone_number: phone,
                properties: compact({
                  ...others,
                  $consent_form_id: form.id,
                  $consent_form_version: form.versionId,
                  $consent_method: "Klaviyo Form",
                  $exchange_id: tracker.identity.exchangeId,
                  $timezone_offset: -new Date().getTimezoneOffset() / 60,
                }),
              }),
              subscriptions: describeConsents(submission, email, phone),
            },
            type: "profile",
          },
        },
      },
      relationships: { ...listOfForm(listId), ...relate(form) },
      type: "subscription",
    },
    ...(needsCode && { meta: { send_otp_code: true } }),
  };
};

/** Events of this session that Klaviyo did not get yet. */
export const missingEvents = (
  form: Form,
  view: View,
  { viewId }: Action
): VisitorEvent[] =>
  eventsFor(
    form,
    form.views.find(({ id }) => id === view.parentId) ?? view,
    viewId
  ).filter((kind) => !hasHappened(form, kind));

const attributesOf = (body: Fields) => fieldsOf(fieldsOf(body.data).attributes);
const profileOf = (body: Fields) =>
  fieldsOf(fieldsOf(fieldsOf(attributesOf(body).profile).data).attributes);

/** The email address and the list of a subscription. */
export const readSubscription = (body: Fields | undefined) => {
  const { email, properties } = profileOf(body ?? {});
  const { list } = fieldsOf(fieldsOf(body?.data).relationships);
  return {
    email: textOf(email) || textOf(fieldsOf(properties).$email),
    listId: textOf(fieldsOf(fieldsOf(list).data).id),
  };
};

/** Ask for a new code. The first request already sent the consents. */
export const describeResend = (body: Fields) => {
  const { email, phone_number, properties } = profileOf(body);
  const profile: Fields = {
    phone_number,
    properties: { ...fieldsOf(properties), ...(email && { $email: email }) },
  };
  return {
    body: {
      data: {
        attributes: {
          profile: { data: { attributes: profile, type: "profile" } },
        },
        relationships: fieldsOf(body.data).relationships,
        type: "subscription",
      },
      meta: { send_otp_code: true },
    } satisfies Fields,
    profile,
  };
};
