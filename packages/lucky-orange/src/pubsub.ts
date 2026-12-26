import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { LuckyOrangeHosts } from "./hosts.js";

const mostRenewals = 5;
const jsonHeaders = {
  Accept: "application/json",
  "Content-Type": "application/json",
};
const encode = (item: Fields) => {
  const bytes = new TextEncoder().encode(JSON.stringify(item));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
};

/** Google Cloud Pub/Sub takes the messages when the socket fails. */
export const createPublisher = (
  signal: AbortSignal,
  hosts: LuckyOrangeHosts
) => {
  let access: string | undefined;
  let renewals = 0;
  const authorize = async () => {
    const response = await fetch(`https://${hosts.api}/public-auth`, {
      headers: jsonHeaders,
      method: "GET",
      referrerPolicy: "no-referrer",
      signal,
    });
    if (!response.ok) {
      throw new Error(`Access was refused with status ${response.status}`);
    }
    return textOf(fieldsOf(parseFields(await response.text())).access_token);
  };
  const publish = async (topic: string, items: Fields[]): Promise<void> => {
    access ??= await authorize();
    const response = await fetch(
      `https://${hosts.pubsub}/v1/projects/lucky-orange/topics/${topic}:publish`,
      {
        body: JSON.stringify({
          messages: items.map((item) => ({ data: encode(item) })),
        }),
        headers: { ...jsonHeaders, Authorization: `Bearer ${access}` },
        method: "POST",
        referrerPolicy: "no-referrer",
        signal,
      }
    );
    if (response.ok) {
      renewals = 0;
      return;
    }
    const isExpired = response.status === 401 || response.status === 403;
    if (!isExpired || renewals === mostRenewals) {
      throw new Error(`Pub/Sub replied with status ${response.status}`);
    }
    renewals += 1;
    access = undefined;
    await publish(topic, items);
  };
  return { publish };
};
export type Publisher = ReturnType<typeof createPublisher>;
