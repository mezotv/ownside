import { fieldsOf, isText, listOf } from "@ownside/core/values";

import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { isTrue, patternOf } from "./values.js";

const cached = /\.cdn\.ampproject\.org$|^cdn\.ampproject\.org$/u;
export const hostOf = (url: string) =>
  URL.canParse(url) ? new URL(url).hostname : "";

/** Whether two hosts belong together, so that one may pass values to the other. */
export const relatedHosts = (left: string, right: string) =>
  left !== "" &&
  right !== "" &&
  (left === right || left.includes(`.${right}`) || right.includes(`.${left}`));

/** Read the linker setting of an event together with the domains of the account. */
export const linkerSettings = (
  event: TagEvent,
  accountDomains: readonly (string | RegExp)[] = []
) => {
  const settings = fieldsOf(valueOf(event, "linker"));
  const domains = [
    ...listOf(settings.domains).flatMap(
      (domain) => (isText(domain) ? domain : patternOf(domain)) ?? []
    ),
    ...accountDomains,
  ];
  const accepts = settings.accept_incoming;
  return {
    accepts:
      accepts !== false &&
      (isTrue(accepts) ||
        domains.length > 0 ||
        cached.test(hostOf(document.referrer))),
    domains,
    forms: isTrue(settings.decorate_forms),
    fragment: settings.url_position === "fragment",
  };
};

export const matchesDomain = (
  host: string,
  domains: readonly (string | RegExp)[]
) =>
  domains.some((domain) =>
    domain instanceof RegExp ? domain.test(host) : host.includes(domain)
  );
