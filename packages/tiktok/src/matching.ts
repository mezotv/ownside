import { hashUnlessDigest as hash, isSha256 } from "@ownside/core/crypto";

import type { Identity } from "./types.js";

const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const phone = /^\+?\d{7,15}$/u;
const normalize = (key: string, value: string) => {
  if (isSha256(value)) {
    return value;
  }
  switch (key) {
    case "email": {
      return address.test(value) ? value.trim().toLowerCase() : "";
    }
    case "phone_number": {
      return phone.test(value) ? value : "";
    }
    default: {
      return value;
    }
  }
};

/** An external ID is sent as it is, but an email address there is a contact. */
const isContact = (key: string, value: string) =>
  key === "external_id" && address.test(String(value).trim());

const labels = [
  "raw_email",
  "raw_auto_email",
  "raw_phone",
  "raw_auto_phone",
  "hashed_email",
  "hashed_phone",
  "raw_eb_email",
  "raw_eb_phone",
  "hashed_eb_email",
  "hashed_eb_phone",
];
export const diagnostics = (raw: Identity) => {
  const valid = new Set<string>();
  const email = normalize("email", raw.email?.trim() ?? "");
  const number = normalize("phone_number", raw.phone_number?.trim() ?? "");
  if (email) {
    valid.add(isSha256(email) ? "hashed_email" : "raw_email");
  }
  if (number) {
    valid.add(isSha256(number) ? "hashed_phone" : "raw_phone");
  }
  return Object.fromEntries(
    labels.map((key) => [key, { label: valid.has(key) ? "valid" : "missing" }])
  );
};

const protectedFields = [
  "email",
  "phone_number",
  "first_name",
  "last_name",
] as const;

/** The usable fields that cannot be sent before their digest is ready. */
const unhashedFields = (raw: Identity) => {
  const fields: (keyof Identity)[] = protectedFields.filter((key) => {
    const value = normalize(key, raw[key]?.trim() ?? "");
    return value && !isSha256(value);
  });
  if (raw.external_id && isContact("external_id", raw.external_id)) {
    fields.push("external_id");
  }
  return fields;
};
export const hasProtectedIdentity = (raw: Identity) =>
  unhashedFields(raw).length > 0;

// Only these explicit fields and already-computed digests can be sent
// synchronously when navigation cannot wait for Web Crypto.
export const availableIdentity = (raw: Identity): Identity => {
  const data: Identity = {};
  for (const key of [
    "external_id",
    "city",
    "state",
    "country",
    "zip_code",
  ] as const) {
    const value = raw[key];
    if (value && !isContact(key, value)) {
      data[key] = value;
    }
  }
  for (const key of protectedFields) {
    const value = raw[key]?.trim();
    if (value && isSha256(value)) {
      data[key] = value.toLowerCase();
    }
  }
  return data;
};

export interface Matching {
  labels: ReturnType<typeof diagnostics>;
  user: Identity;
}
/**
 * Apply a new identity. A new value without a digest, because hashing has not
 * finished or failed, still replaces the earlier value of that field.
 */
export const applyIdentity = (
  prior: Matching,
  raw: Identity,
  next: Identity
): Matching => {
  const missing = unhashedFields(raw).filter((key) => !next[key]);
  if (!missing.length && !Object.keys(next).length) {
    return prior;
  }
  const kept = (data: Identity): Identity =>
    Object.fromEntries(
      Object.entries(data).filter(([name]) =>
        missing.every((key) => key !== name)
      )
    );
  return {
    labels: diagnostics(kept(raw)),
    user: { ...kept(prior.user), ...next },
  };
};

/** One failed digest must not cost the other fields. */
const digest = async (value: string) => {
  try {
    return await hash(value);
  } catch {
    return "";
  }
};

export const match = async (raw: Identity): Promise<Identity> => {
  const data = availableIdentity(raw);
  await Promise.all(
    unhashedFields(raw).map(async (key) => {
      const value = raw[key]?.trim() ?? "";
      const hashed = await digest(
        key === "external_id" ? value.toLowerCase() : normalize(key, value)
      );
      if (hashed) {
        data[key] = hashed;
      }
    })
  );
  return data;
};
