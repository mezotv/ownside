import { request } from "@ownside/core/request";
import { parseFields, textOf } from "@ownside/core/values";

import { decryptReply, importSecret, sealFor } from "./uid-crypto.js";
import { isIdentity } from "./uid-identity.js";
import type { UidIdentity } from "./uid-identity.js";

export interface UidKeys {
  /** The public key from the UID portal, such as `UID2-X-P-…`. */
  serverPublicKey: string;
  subscriptionId: string;
}
export type OperatorReply =
  | { identity: UidIdentity; status: "success" }
  | { status: "expired_token" | "optout" };

// The key starts with the product, the environment and a separator.
const keyPrefix = 9;

const readReply = (text: string): OperatorReply => {
  const reply = parseFields(text);
  if (reply?.status === "optout" || reply?.status === "expired_token") {
    return { status: reply.status };
  }
  if (reply?.status === "success" && isIdentity(reply.body)) {
    return { identity: reply.body, status: "success" };
  }
  throw new Error("The UID service returned an unexpected answer");
};

/** Talk to a UID operator. Replies are encrypted for this browser. */
export class Operator {
  baseUrl: string;
  private readonly active = new Set<AbortController>();
  private readonly client: string;
  private readonly life = new AbortController();
  constructor(baseUrl: string, client: string) {
    this.baseUrl = baseUrl;
    this.client = client;
  }
  get busy() {
    return this.active.size > 0;
  }
  abort() {
    for (const controller of this.active) {
      controller.abort();
    }
    this.active.clear();
  }
  /** Stop for good. A request that is still being prepared is not sent. */
  close() {
    this.life.abort();
    this.abort();
  }
  private async post(path: string, body: string) {
    this.life.signal.throwIfAborted();
    const controller = new AbortController();
    this.active.add(controller);
    const reply = await request({
      body,
      signal: controller.signal,
      url: `${this.baseUrl}/v2/token/${path}?client=${this.client}`,
    });
    this.active.delete(controller);
    controller.signal.throwIfAborted();
    return reply;
  }
  async generate(
    identifier: string,
    { serverPublicKey, subscriptionId }: UidKeys
  ) {
    const timestamp = Date.now();
    const sealed = await sealFor(
      serverPublicKey.slice(keyPrefix),
      identifier,
      timestamp
    );
    const { status, text } = await this.post(
      "client-generate",
      JSON.stringify({
        iv: sealed.iv,
        payload: sealed.payload,
        public_key: sealed.publicKey,
        subscription_id: subscriptionId,
        timestamp,
      })
    );
    if (status !== 200) {
      const message = textOf(parseFields(text)?.message);
      throw new Error(message ?? `The UID service returned status ${status}`);
    }
    return readReply(await decryptReply(sealed.key, text));
  }
  async refresh(identity: UidIdentity) {
    const { status, text } = await this.post("refresh", identity.refresh_token);
    const secret = identity.refresh_response_key;
    return readReply(
      secret && status === 200
        ? await decryptReply(await importSecret(secret), text)
        : text
    );
  }
}
