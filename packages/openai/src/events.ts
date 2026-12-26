import { isSha256 } from "@ownside/core/crypto";

export const formats = {
  appointment_scheduled: "customer_action",
  checkout_started: "contents",
  contents_viewed: "contents",
  custom: "custom",
  items_added: "contents",
  lead_created: "customer_action",
  order_created: "contents",
  page_viewed: "contents",
  registration_completed: "customer_action",
  subscription_created: "plan_enrollment",
  trial_started: "plan_enrollment",
} as const;

export type EventName = keyof typeof formats;

export interface Content {
  id?: string;
  name?: string;
  content_type?: string;
  quantity?: number;
  amount?: number;
  currency?: string;
}

type Amount =
  | { amount: number; currency: string }
  | { amount?: never; currency?: string };
type DataFormat = (typeof formats)[EventName];
type Data<T extends DataFormat> = Amount & {
  type: T;
} & (T extends "customer_action"
    ? { contents?: never }
    : { contents?: readonly Content[] }) &
  (T extends "custom" | "plan_enrollment"
    ? { plan_id?: string }
    : { plan_id?: never });

export interface EventOptions {
  eventId?: string;
  event_id?: string;
  opt_out?: boolean;
}

export type Measurement = {
  [K in EventName]: K extends "custom"
    ? [
        name: K,
        data: Data<"custom">,
        options: EventOptions & { custom_event_name: string },
      ]
    : [name: K, data: Data<(typeof formats)[K]>, options?: EventOptions];
}[EventName];

const currency = /^[a-z]{3}$/iu;
const customName = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/iu;
const text = (value?: string) =>
  value === undefined || (value === String(value) && value.length > 0);
const integer = (value?: number) =>
  value === undefined || Number.isInteger(value);
const validCurrency = (value?: string) =>
  value === undefined || (value === String(value) && currency.test(value));

const content = (item: Content) => ({
  amount: item.amount,
  content_type: item.content_type,
  currency: item.currency,
  id: item.id,
  name: item.name,
  quantity: item.quantity,
});

const validItem = (item: Content) =>
  item &&
  text(item.id) &&
  text(item.content_type) &&
  (item.name === undefined || item.name === String(item.name)) &&
  integer(item.amount) &&
  integer(item.quantity) &&
  validCurrency(item.currency);

const validate = (args: Measurement) => {
  const [name, data, options] = args;
  if (!Object.hasOwn(formats, name) || !data || data.type !== formats[name]) {
    return false;
  }
  if (
    !integer(data.amount) ||
    !validCurrency(data.currency) ||
    (data.amount !== undefined && !data.currency)
  ) {
    return false;
  }
  const custom = args[0] === "custom" ? args[2]?.custom_event_name : undefined;
  if (
    name === "custom" &&
    (!custom ||
      !customName.test(custom) ||
      Object.hasOwn(formats, custom.toLowerCase()))
  ) {
    return false;
  }
  if (
    !text(options?.event_id) ||
    !text(options?.eventId) ||
    ![undefined, true, false].includes(options?.opt_out)
  ) {
    return false;
  }
  return true;
};

export const prepare = (args: Measurement) => {
  if (!validate(args)) {
    return;
  }
  const [name, data, options] = args;
  const custom = args[0] === "custom" ? args[2].custom_event_name : undefined;
  const contents = data.type === "customer_action" ? undefined : data.contents;
  if (
    contents !== undefined &&
    !(Array.isArray(contents) && contents.every(validItem))
  ) {
    return;
  }
  const plan =
    data.type === "plan_enrollment" || data.type === "custom"
      ? data.plan_id
      : undefined;
  if (!text(plan)) {
    return;
  }
  return {
    custom_event_name: custom,
    data: {
      amount: data.amount,
      contents: contents?.map(content),
      currency: data.currency,
      plan_id: plan,
      type: data.type,
    },
    id: options?.event_id ?? options?.eventId ?? crypto.randomUUID(),
    opt_out: options?.opt_out,
    type: name,
  };
};

export interface User {
  email_sha256?: string;
  phone_number_sha256?: string;
  phone_number_with_plus_sha256?: string;
  external_id_sha256?: string;
  first_name_sha256?: string;
  last_name_sha256?: string;
  country?: string;
  city?: string;
  region?: string;
  postal_code?: string;
  zip_code?: string;
}
const country = /^[a-z]{2}$/iu;
const digest = (value?: string) =>
  value && value === String(value) && isSha256(value.trim())
    ? value.trim().toLowerCase()
    : undefined;
const geo = (value?: string, max = 128) =>
  value && value === String(value) && value.length <= max ? value : undefined;
export const matching = (user?: User) => {
  if (!user) {
    return;
  }
  const fields = {
    co: user.country && country.test(user.country) ? user.country : undefined,
    ct: geo(user.city),
    eid: digest(user.external_id_sha256),
    em: digest(user.email_sha256),
    fn: digest(user.first_name_sha256),
    ln: digest(user.last_name_sha256),
    pc: geo(user.postal_code ?? user.zip_code, 32),
    ph: digest(user.phone_number_sha256),
    php: digest(user.phone_number_with_plus_sha256),
    rg: geo(user.region),
  };
  return Object.values(fields).some(Boolean) ? { in: fields } : undefined;
};
