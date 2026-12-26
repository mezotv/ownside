import { readStorage } from "@ownside/core/storage";

type SiteId = number | string;
export interface SiteGlobals extends Window {
  Ecwid?: { getAppPublicConfig: (app: string) => SiteId | null | undefined };
  LOSiteId?: SiteId;
  __lo_site_id?: SiteId;
  __wtw_lucky_site_id?: SiteId;
}

const scriptSiteId = () =>
  Array.from(
    document.querySelectorAll<HTMLScriptElement>('script[src*="lo.js"]'),
    ({ src }) => new URL(src).searchParams.get("site-id")
  ).find(Boolean);

/** Find the site ID where the snippets of Lucky Orange leave it. */
export const findSiteId = (host: SiteGlobals) => {
  const id =
    readStorage("localStorage", "lo-debug-site-id") ||
    scriptSiteId() ||
    host.LOSiteId ||
    host.__lo_site_id ||
    host.__wtw_lucky_site_id ||
    host.Ecwid?.getAppPublicConfig("lucky-orange");
  return id ? String(id) : undefined;
};
