import { defineVendor, expectConfig, skip } from "@ownside/events/vendor";
import type {
  Grants,
  Item,
  Purpose,
  StandardName,
  VitalSource,
  RumEvent,
} from "@ownside/events/vendor";

/** The handler owns the consent switch. */
export type Settings<Factory extends (...args: never[]) => void> = Omit<
  NonNullable<Parameters<Factory>[0]>,
  "consent" | "measureVitals"
>;

type Properties = Record<string, string | number | boolean>;
interface Amounts {
  value?: number;
  currency?: string;
  order_id?: string;
}
interface Hit {
  amounts: Amounts;
  event: string;
  payload: Properties;
  items?: readonly Item[] | undefined;
}
export const properties = ({ payload, items }: Hit) =>
  items
    ? { ...payload, items: items.map((item) => ({ ...item })) }
    : { ...payload };

interface Client {
  dispose: () => void;
}
interface Connection<Name, For, Service extends Client> {
  name: Name;
  purpose: For;
  account: string | number | undefined;
  open: (granted: boolean, grants: Grants, vitals?: VitalSource) => Service;
  rum?: (client: Service, event: RumEvent) => void;
  update?: (client: Service, grants: Grants) => void;
  refuse: (client: Service) => void;
  page?: (client: Service) => Promise<void> | void;
  /** Some clients count the initial page even with history tracking off. */
  countsFirstPage?: boolean;
}
interface Events<Service> {
  send: (client: Service, hit: Hit, id: string) => Promise<void> | void;
  names?: Partial<Record<StandardName, string>>;
  missing?: "not_configured" | "unsupported_event";
}

/** Keep the synchronous receipt, then report a later rejection through onIssue. */
const watch = async (result: Promise<void>, rejected: () => void) => {
  try {
    await result;
  } catch {
    rejected();
  }
};
export const accepted = (result: boolean) => {
  if (!result) {
    throw new Error("The vendor rejected the event.");
  }
};
const connect = <
  Name extends string,
  For extends Purpose,
  Service extends Client,
>(
  options: Connection<Name, For, Service> & Partial<Events<Service>>
) => {
  const { account, name, purpose, open, refuse, page, send, names } = options;
  const prepare = (
    standard: StandardName,
    payload: Properties & Amounts,
    items?: readonly Item[]
  ) => {
    const event = names ? names[standard] : standard;
    return send && event
      ? { amounts: payload, event, items, payload }
      : skip(options.missing ?? "unsupported_event");
  };
  return {
    account: `${name}:${account}`,
    forget() {
      const client = open(false, { marketing: false, measurement: false });
      try {
        refuse(client);
      } finally {
        client.dispose();
      }
    },
    map: {
      add_to_cart: ({ items, ...fields }) =>
        prepare("add_to_cart", fields, items),
      begin_checkout: ({ items, ...fields }) =>
        prepare("begin_checkout", fields, items),
      generate_lead: ({ value, currency }) =>
        prepare(
          "generate_lead",
          currency === undefined ? {} : { currency, value }
        ),
      purchase: ({ items, ...fields }) => prepare("purchase", fields, items),
      sign_up: ({ method }) =>
        prepare("sign_up", method === undefined ? {} : { method }),
    },
    name,
    problem: expectConfig(
      Boolean(account?.toString().trim()),
      "account",
      "Supply the vendor account or site ID."
    ),
    purpose,
    start(grants, rejected, vitals) {
      const client = open(true, grants, vitals);
      const { update, rum } = options;
      // A grant on a later route also starts the client on its first page.
      let countedOnStart = options.countsFirstPage;
      return {
        dispose: () => client.dispose(),
        page(reason) {
          if (!page || reason === "restore") {
            return false;
          }
          const counted = countedOnStart && reason !== "manual";
          countedOnStart = false;
          if (!counted) {
            const result = page(client);
            if (result) {
              void watch(result, () => rejected?.());
            }
          }
          return true;
        },
        refuse: () => refuse(client),
        rum: rum ? (event) => rum(client, event) : undefined,
        send(hit, id) {
          const result = send?.(client, hit, id);
          if (result) {
            void watch(result, () => rejected?.(hit.event));
          }
        },
        updateConsent: update ? (next) => update(client, next) : undefined,
      };
    },
  } satisfies Parameters<typeof defineVendor<Hit, Name, For>>[0];
};

/** Accept named custom events, subject to the purpose and shareWith checks. */
export const named = <
  const Name extends string,
  const For extends Purpose,
  Service extends Client,
>(
  options: Connection<Name, For, Service> & Events<Service>
) =>
  defineVendor<Hit, Name, For>({
    ...connect(options),
    custom: (event, payload) => ({ amounts: {}, event, payload }),
  });

/** Without a sender, this client only participates in consent and page views. */
export const limited = <
  const Name extends string,
  const For extends Purpose,
  Service extends Client,
>(
  options: Connection<Name, For, Service> & (Events<Service> | { send?: never })
) => defineVendor<Hit, Name, For>(connect(options));
