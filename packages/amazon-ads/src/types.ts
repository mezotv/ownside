import type { Fields, Value } from "@ownside/core/values";

/** Endpoint region of the advertising account. */
export type AmazonRegion = "EU" | "FE" | "NA";
export type AmazonAttributes = Fields | Fields[];

export interface AmazonGdpr {
  consent?: string | undefined;
  enabled: boolean;
}
export interface AmazonUserData {
  /** Plain text or a SHA-256 digest. Plain text is normalized and hashed. */
  email?: string;
  phonenumber?: string;
  gdpr?: AmazonGdpr;
  /** Token lifetime in seconds. The default is 9600. */
  ttl?: number;
}
export interface AmazonTcf {
  gdpr?: number | string | undefined;
  gdpr_consent?: string | undefined;
  gdpr_pd?: number | string | undefined;
}
export interface HashedRecord {
  record: string;
  type: "email" | "phonenumber";
}
export interface TokenRequest {
  consentString?: Fields;
  gdpr: AmazonGdpr | null;
  hashedRecords: HashedRecord[] | null;
  ttl: number | null;
}
/** Input for `amznConsent`, the Amazon Consent Signal. */
export interface AmazonConsentInput {
  countryCode?: string;
  enableAdStorage?: boolean;
  enableUserData?: boolean;
  gpp?: string;
  ipAddress?: string;
  tcf?: string;
  timestamp?: string;
  version?: 1;
}

export type AmazonCommand = readonly [name: string, ...args: Value[]];
export type AmazonQueueEntry = [
  args: Iterable<Value>,
  timestamp?: number | undefined,
];
export interface AmazonFunction {
  (...command: AmazonCommand): Promise<void> | undefined;
  /** Present until the tag has read the queue. */
  q?: AmazonQueueEntry[];
  version?: string;
}

export interface AmazonSettings {
  /**
   * Follow the event rules that Amazon stores for an account. They are fetched as
   * JSON, and only for tags on Amazon's allowlist. Defaults to true.
   */
  rules?: boolean;
  /**
   * Let those rules read email addresses and phone numbers, only inside this
   * element. Without it, contact detection stays off.
   */
  matchingScope?: ParentNode;
}
