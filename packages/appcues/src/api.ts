import { request } from "@ownside/core/request";
import { parseFields } from "@ownside/core/values";

import type { Hub } from "./hub.js";

/** Requests for one item of content. All of them read data as JSON. */
export const createApi = (hub: Hub) => {
  const { signal, site } = hub;
  const read = async (url: string, signature?: string) => {
    const headers: Record<string, string> = {};
    if (signature) {
      headers.Authorization = `Bearer ${signature}`;
    }
    const { status, text } = await request({
      headers,
      method: "GET",
      signal,
      url,
    });
    // Nothing may start from an answer that arrives with a refusal.
    return status === 200 && !signal.aborted ? parseFields(text) : undefined;
  };
  const page = () =>
    site.flags.stripQueryParams === true
      ? (location.href.split("?")[0] ?? "")
      : location.href;
  const account = encodeURIComponent(site.accountId);
  const forUser = (path: string, version = "v1") => {
    const id = encodeURIComponent(
      String(hub.userId() || hub.state.user._localId)
    );
    return read(
      `https://${site.apiHost}/${version}/accounts/${account}/users/${id}/${path}`,
      site.page().userIdSignature
    );
  };
  return {
    checklist: (id: string) => forUser(`checklist/${encodeURIComponent(id)}`),
    content: (id: string) => forUser(`content/${encodeURIComponent(id)}`),
    experience: (id: string) =>
      forUser(`experience_content/${encodeURIComponent(id)}`),
    flows: () => forUser(`widget?url=${encodeURIComponent(page())}`),
    history: () => forUser("history"),
    // Appcues' launchpad elements write the version of the API with an extra slash.
    launchpad: (orderBy: string) =>
      forUser(
        `widget?${new URLSearchParams([
          ["url", page()],
          ["order_by", orderBy],
        ]).toString()}`,
        "v1/"
      ),
    theme: (id: string) =>
      read(
        `${site.fastBase}/v1/accounts/${account}/styles/${encodeURIComponent(id)}`
      ),
  };
};
export type Api = ReturnType<typeof createApi>;
