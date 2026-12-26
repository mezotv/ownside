import { readCookie } from "@ownside/core/cookies";

import { inSeconds } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import type { Network } from "./network.js";
import type { Visitor } from "./visitor.js";

const checkedName = "__attentive_dv";

/** Ask Attentive once a day whether this visitor ID is shared by several people. */
export const checkVisitor = (
  domain: string,
  visitor: Visitor,
  cookies: Cookies,
  network: Network
) => {
  if (readCookie(checkedName) !== undefined) {
    return;
  }
  const wait = (hours: number) =>
    cookies.set(checkedName, "1", inSeconds(hours * 3600));
  const ask = async () => {
    try {
      const response = await fetch(
        `https://${domain}/d/?attn_vid=${visitor.getId()}`,
        { signal: network.signal }
      );
      const answer = await response.text();
      if (network.signal.aborted) {
        return;
      }
      if (answer.includes("true")) {
        visitor.rotate();
      }
      wait(24);
    } catch {
      if (!network.signal.aborted) {
        wait(2);
      }
    }
  };
  const asked = ask();
  void network.track(asked);
  return asked;
};
