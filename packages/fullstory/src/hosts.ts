const vendorHost = /^(?:[^.]+\.)*(?:fullstory|onfire)\.[^.]+(?:\/|$)/u;
const services = /^(?:rs|rs-2|edge|www|app)\./u;

/** The data region at the end of an organization ID such as `o-1A2B3C-eu1`. */
export const regionOf = (organization: string) => {
  const parts = organization.split("-");
  const region = parts.at(-1);
  return parts.length >= 3 && parts[0]?.length === 1 && region !== "na1"
    ? region
    : undefined;
};

const serviceHost = (host: string, service: string) =>
  vendorHost.test(host) ? `${service}.${host.replace(services, "")}` : host;

export interface Hosts {
  app: string;
  edge: string;
  recorder: string;
}

/** Hosts of the services. An address that is not Fullstory's, such as a relay, serves all. */
export const resolveHosts = (organization: string, host?: string): Hosts => {
  const region = regionOf(organization);
  const base = host || `${region ? `${region}.` : ""}fullstory.com`;
  const regional =
    region && vendorHost.test(base) && !base.includes(`${region}.`)
      ? `${region}.${base.replace(services, "")}`
      : base;
  return {
    app: serviceHost(regional, "app"),
    edge: serviceHost(regional, "edge"),
    recorder: serviceHost(regional, "rs"),
  };
};
