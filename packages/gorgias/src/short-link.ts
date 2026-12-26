import { textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

/** Where to count a click on a short link of Convert, if this is one. */
export const trackAddress = (address: Value) => {
  const link = textOf(address) ?? "";
  if (!URL.canParse(link)) {
    return;
  }
  const { origin, pathname, protocol } = new URL(link);
  return /^https?:$/u.test(protocol) && /^\/r\/[\w-]+$/u.test(pathname)
    ? `${origin}${pathname}/track`
    : undefined;
};
