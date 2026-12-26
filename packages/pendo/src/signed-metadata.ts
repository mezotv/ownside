import type { Fields } from "@ownside/core/values";
import { isText, parseFields } from "@ownside/core/values";

import type { Config } from "./config.js";

const tokenPattern = /^[\w-]+\.[\w-]+\.[\w-]*$/u;
const claimsOf = (token: string) => {
  try {
    const body = (token.split(".")[1] ?? "")
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    const bytes = Uint8Array.from(
      atob(body),
      (character) => character.codePointAt(0) ?? 0
    );
    return parseFields(new TextDecoder().decode(bytes));
  } catch {
    // An unreadable token carries no claims.
  }
};
export interface Signature extends Fields {
  jwt: string;
  signingKeyName: string;
}

/** Metadata that a server signed. The token goes along with every request. */
export const createSignedMetadata = (config: Config) => {
  let signature: Signature | undefined;
  return {
    /** Take the claims of a token, when the account allows tokens and this one is valid. */
    accept({ jwt, signingKeyName }: Fields) {
      if (!config.flag("enableSignedMetadata")) {
        return;
      }
      if (
        isText(jwt) &&
        isText(signingKeyName) &&
        signingKeyName &&
        tokenPattern.test(jwt)
      ) {
        const claims = claimsOf(jwt);
        if (claims) {
          signature = { jwt, signingKeyName };
        }
        return claims;
      }
    },
    current: () => signature,
  };
};
export type SignedMetadata = ReturnType<typeof createSignedMetadata>;
