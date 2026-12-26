import { isSha256, hashUnlessDigest as hash } from "@ownside/core/crypto";

import type { UserData } from "./types.js";

// The pinned pixel sends this single, non-user-specific digest for every Apple relay address.
const RELAY_DIGEST =
  "b68919aff001d8366249403a2544fba2d833084f1ad22839b6310aadacb6a138";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PHONE = /^\d{7,15}$/u;
const BIRTHDATE = /^\d{8}$/u;
const CODE = /^[a-z]{2}$/u;
const FEMALE = /^(?:f|female|woman)$/u;
const MALE = /^(?:m|male|man)$/u;

const gender = (value: string) => {
  if (FEMALE.test(value)) {
    return "f";
  }
  return MALE.test(value) ? "m" : "";
};

const normalize = (key: string, raw: string): string => {
  const value = String(raw).trim().toLowerCase();
  if (isSha256(value)) {
    return value;
  }
  switch (key) {
    case "em": {
      return EMAIL.test(value) ? value : "";
    }
    case "ph": {
      const digits = value.replaceAll(/\D/gu, "");
      return PHONE.test(digits) ? digits : "";
    }
    case "db": {
      const digits = value.replaceAll(/\D/gu, "");
      return BIRTHDATE.test(digits) ? digits : "";
    }
    case "fn":
    case "ln": {
      return value.replaceAll(/[\p{P}\s]/gu, "");
    }
    case "ge": {
      return gender(value);
    }
    case "ct": {
      return value.replaceAll(/[^a-z0-9]/gu, "");
    }
    case "st":
    case "country": {
      return CODE.test(value) ? value : "";
    }
    case "zp": {
      return value.split("-")[0]?.replaceAll(/\s/gu, "") ?? "";
    }
    case "external_id": {
      return value.replaceAll(/\s/gu, "");
    }
    default: {
      return "";
    }
  }
};

const mask = (value: string) =>
  value
    .replaceAll(/[a-z]/gu, "*")
    .replaceAll(/[A-Z]/gu, "^")
    .replaceAll(/[0-9]/gu, "#")
    .replaceAll(/[^ -~]/gu, "~");

export const match = async (
  data: UserData,
  source: "explicit" | "form" = "explicit"
) => {
  const pairs = await Promise.all(
    Object.entries(data).map(async ([key, raw]) => {
      if (raw === undefined || raw === null) {
        return null;
      }
      const value = normalize(key, raw);
      const email = key === "em" ? value : "";
      const normalized = email.endsWith("@privaterelay.appleid.com")
        ? RELAY_DIGEST
        : value;
      if (!normalized) {
        return null;
      }
      const digest = await hash(normalized);
      return { digest, email, key, normalized, raw: String(raw) };
    })
  );
  const fields = new URLSearchParams();
  const prefix = source === "form" ? "udff" : "ud";
  for (const pair of pairs) {
    if (pair) {
      if (pair.email.endsWith("@privaterelay.appleid.com")) {
        fields.set("ped", "1");
      } else if (pair.email.endsWith("@icloud.com")) {
        fields.set("ped", "2");
      }
      const field = `${prefix}[${pair.key}]`;
      if (pair.key !== "ge") {
        fields.set(`c${field}`, mask(pair.raw));
        fields.set(`nc${field}`, mask(pair.normalized));
      }
      if (
        pair.key !== "ge" ||
        pair.raw.trim().length === 1 ||
        isSha256(pair.raw)
      ) {
        fields.set(field, pair.digest);
      }
      fields.set(`a${field}[0][v]`, pair.digest);
      fields.set(`a${field}[0][s]`, source === "form" ? "1" : "0");
    }
  }
  return fields;
};
