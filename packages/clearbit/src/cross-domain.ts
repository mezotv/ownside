import { randomId } from "@ownside/core/crypto";
import { request } from "@ownside/core/request";
import { parseFields, textOf } from "@ownside/core/values";

const siteOf = (host: string) => host.split(".").slice(-2).join(".");

interface Found {
  domain: string;
  id: string;
}
/**
 * Ask servers on other domains for the visitor's shared ID. The first answer wins.
 * Without one, a new ID is made, unless a server failed.
 */
export const findSharedId = async (
  servers: string[],
  apiKey: string,
  signal: AbortSignal
): Promise<Found | undefined> => {
  const others = servers.filter(
    (server) => siteOf(server) !== siteOf(location.hostname)
  );
  let hasFailed = false;
  const ask = async (domain: string): Promise<Found> => {
    const { status, text } = await request({
      credentials: true,
      method: "GET",
      signal,
      url: `https://${domain}/v1/id/${apiKey}`,
    });
    const id = textOf(parseFields(text)?.id);
    const isAnswered = status >= 200 && status < 300;
    hasFailed ||= !isAnswered;
    if (!isAnswered || !id) {
      throw new Error("No shared ID");
    }
    return { domain, id };
  };
  try {
    return await Promise.any(others.map(ask));
  } catch {
    return hasFailed
      ? undefined
      : { domain: location.hostname, id: randomId() };
  }
};
