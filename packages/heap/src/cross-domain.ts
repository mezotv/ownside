import { fieldsOf } from "@ownside/core/values";

import type { Engine } from "./engine.js";

const parameter = "_hp5_cdc";
/** Read the visitor that a link from another site of the same owner carries. */
export const transferredVisitor = () => {
  const { hash, search } = location;
  const start = hash.indexOf("?");
  const text =
    new URLSearchParams(search).get(parameter) ??
    (start === -1
      ? null
      : new URLSearchParams(hash.slice(start + 1)).get(parameter));
  if (!text) {
    return;
  }
  const [envId, userId, sessionId, time, identity] = text.split(";");
  return { envId, identity, sessionId, time, userId };
};

const withParameter = (address: string, value: string) => {
  const url = new URL(address);
  const route = /^#(?<bang>!?)(?<path>\/[^?]*)(?:\?(?<query>[^?]*))?/u.exec(
    url.hash
  )?.groups;
  if (!route) {
    url.searchParams.set(parameter, value);
    return url.href;
  }
  const query = new URLSearchParams(route.query ?? "");
  query.set(parameter, value);
  url.hash = `${route.bang ?? ""}${route.path ?? ""}?${query}`;
  return url.href;
};
/** Add the visitor to a link when it leads to one of the supported sites. */
export const decorateLink = (engine: Engine, link: HTMLAnchorElement) => {
  const { envId, settings, visitor } = engine;
  const target = new URL(link.href);
  const labels = target.hostname.split(".");
  const isSupported = settings.supportedDomains?.some(
    (site) => labels.slice(-site.split(".").length).join(".") === site
  );
  if (target.hostname === location.hostname || !isSupported) {
    return;
  }
  visitor.ensureSession({ time: Date.now() });
  const { identity, sessionId, sessionProperties, userId } = visitor.record;
  const { time } = fieldsOf(sessionProperties);
  link.href = withParameter(
    link.href,
    [envId, userId, sessionId, time, identity]
      .map((part) => String(part ?? ""))
      .join(";")
  );
};
