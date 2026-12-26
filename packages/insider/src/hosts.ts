import type { Settings } from "./settings.js";

const domain = ".api.useinsider.com";
/** Every address that this tag may contact. */
export const createHosts = ({ partner }: Settings) => {
  const own = `https://${partner.pName}${domain}/`;
  const stats = partner.aau || `https://abacus${domain}/`;
  const defaultLogs = `https://log${domain}/v2/collect`;
  return {
    basketStats: `${stats}set-basket-stats`,
    carrier: "https://carrier.useinsider.com/",
    collector: `https://jb-collector${domain}/store`,
    defaultLogs,
    event: "https://unification.useinsider.com/api/event/v1/insert",
    hit: `https://hit${domain}/hit`,
    identity: "https://unification.useinsider.com/api/identity/v1/get",
    inference: `https://inference${domain}/predict`,
    info: `${own}api/info/`,
    location: `https://locationv2${domain}?v=2&pId=${partner.pId}`,
    logs: partner.lau || defaultLogs,
    onSite: `https://jb-on-site${domain}/handle`,
    optOut: `${own}optout.php`,
    pageLog: `https://falcon.useinsider.com/api/v2/log-tracking/hit/${partner.pName}`,
    purchaseStats: `${stats}set-purchase-stats`,
    pushLogs: `https://wp-log${domain}/v2/collect`,
    router: "https://messaging-router.useinsider.com/setLog",
    segments: `https://segment${domain}/v4/segments/`,
    worker: `${own}worker-new.html`,
  };
};
export type Hosts = ReturnType<typeof createHosts>;
