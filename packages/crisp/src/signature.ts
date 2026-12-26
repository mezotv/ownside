import { hmacSha256Hex } from "@ownside/core/digests";

import type { CrispPlatform } from "./options.js";

/** Sign the parts of a request the way the Crisp relay checks them. */
export const createSigner =
  (platform?: CrispPlatform) =>
  (...parts: (string | number)[]) =>
    platform &&
    `${platform.name}:${hmacSha256Hex(platform.signatureKey, `[${parts.join("|")}]`)}`;

export type Signer = ReturnType<typeof createSigner>;
