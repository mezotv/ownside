import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { digestsOf, emailIn, hashEmbedded } from "./emails.js";
import type { EmailHash, EmailHashes } from "./emails.js";
import { liveConnectError } from "./failures.js";
import { partnerIdentifier } from "./identity-storage.js";

const emailNames = new Set(["email", "emailhash", "hash", "hashedemail"]);

const primitives = new Set(["Boolean", "Number", "Undefined"]);

/** Identifiers that every client on the page shares. */
export class IdentityPool {
  agent: string | undefined;
  readonly emails: EmailHash[] = [];
  readonly extracted = new Map<string, EmailHashes>();
  id5: Fields | undefined;
  ipv4: string | undefined;
  ipv6: string | undefined;
  readonly partners = new Map<string, string>();

  /** Read the cookies or storage entries of other vendors that the site listed. */
  addPartners(names: Iterable<string>) {
    for (const listed of names) {
      const name = listed.trim();
      const stored = partnerIdentifier(name);
      if (stored) {
        const { found, value } = hashEmbedded(stored);
        this.partners.set(name, value);
        for (const digests of found) {
          this.extracted.set(digests.md5, digests);
        }
      }
    }
  }
  /** Keep the first valid address of an event, and its IP addresses and user agent. */
  addEvent(event: Record<string, Value>, failed: (error: Error) => void) {
    const reject = (message: string) =>
      failed(liveConnectError("InvalidCollectedEmailError", message));
    for (const [name, value] of Object.entries(event)) {
      if (!emailNames.has(name.toLowerCase())) {
        continue;
      }
      const text = textOf(value);
      if (text === undefined) {
        const type = Object.prototype.toString.call(value).slice(8, -1);
        const kind = primitives.has(type) ? type.toLowerCase() : "object";
        reject(`Input with ${name} is not a string: ${kind}`);
        continue;
      }
      const email = emailIn(text);
      if (email) {
        this.emails.push(...digestsOf(email));
        break;
      }
      reject(`Invalid email format, key: ${name}`);
    }
    this.agent = textOf(event.userAgent);
    this.ipv4 = textOf(event.ipv4);
    this.ipv6 = textOf(event.ipv6);
  }
  clear() {
    this.partners.clear();
    this.extracted.clear();
    this.emails.length = 0;
    this.agent = undefined;
    this.id5 = undefined;
    this.ipv4 = undefined;
    this.ipv6 = undefined;
  }
}
