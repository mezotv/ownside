import { readContact } from "@ownside/core/automation";
import { sha256 } from "@ownside/core/crypto";

import type { Measurement } from "./events.js";

export interface OpenAIRule {
  selector: string;
  trigger: "click" | "submit";
  measurement: Measurement;
}

export interface AccountOptions {
  pixelId: string;
  matchingScope?: ParentNode;
  rules?: readonly OpenAIRule[];
}

const digest = async (value: string) => [await sha256(value)];

export const formMatch = async (scope: ParentNode) => {
  try {
    const { email, phone } = readContact(scope);
    const address = email?.toLowerCase();
    const digits = phone?.replaceAll(/[\s.()-]/gu, "").replace(/^\+?0*/u, "");
    const valid = digits && /^[1-9]\d{7,14}$/u.test(digits);
    const [em, ph, php] = await Promise.all([
      address && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(address)
        ? digest(address)
        : undefined,
      valid ? digest(digits) : undefined,
      valid ? digest(`+${digits}`) : undefined,
    ]);
    if (em || ph) {
      return { em, ph, php };
    }
  } catch {
    // Matching is optional even when Web Crypto is unavailable.
  }
};
