/** The parts of Adobe's Experience Cloud ID service that Munchkin reads. */
export interface VisitorService {
  getInstance: (orgId: string) =>
    | {
        getLocationHint: () => string | number | undefined;
        getMarketingCloudVisitorID: () => string | undefined;
      }
    | null
    | undefined;
}

const identityCookie =
  /kndctr_(?<org>[A-Za-z0-9-]+)_AdobeOrg_identity=(?<value>[^;]+)/gu;
const clusterCookie =
  /kndctr_(?<org>[A-Za-z0-9-]+)_AdobeOrg_cluster=(?<value>[^;]+)/gu;
const legacyCookie = /AMCV_(?<org>[A-Za-z0-9]+%40AdobeOrg)=(?<value>[^;]+)/gu;
const legacyId = /MCMID(?:%7C|\|)(?<id>[^%|]+)/u;
const legacyRegion = /MCAAMLH-[^%|]+(?:%7C|\|)(?<region>\d+)/u;

const matches = (cookies: string, pattern: RegExp) =>
  Array.from(cookies.matchAll(pattern), ({ groups }) => ({
    org: groups?.org ?? "",
    value: groups?.value ?? "",
  }));

/** Read field 1, a length-delimited string, from the identity protobuf. */
const decodeIdentity = (value: string) => {
  try {
    const text = atob(
      decodeURIComponent(value).replaceAll("_", "/").replaceAll("-", "+")
    );
    const bytes = Array.from(text, (char) => char.codePointAt(0) ?? 0);
    if (bytes.length < 2 || bytes[0] !== 10) {
      return;
    }
    let length = 0;
    let scale = 1;
    let offset = 1;
    for (; offset < bytes.length; offset += 1) {
      const byte = bytes[offset] ?? 0;
      length += (byte % 128) * scale;
      if (byte < 128) {
        offset += 1;
        break;
      }
      scale *= 128;
      if (scale > 2 ** 28) {
        return;
      }
    }
    return bytes.length >= offset + length
      ? text.slice(offset, offset + length) || undefined
      : undefined;
  } catch {
    // Another script can own a cookie with the same name.
  }
};

const edgeIdentity = (orgId: string | undefined, cookies: string) => {
  const clusters = new Map(
    matches(cookies, clusterCookie).map(({ org, value }) => [
      org,
      decodeURIComponent(value),
    ])
  );
  const found: string[] = [];
  for (const { org, value } of matches(cookies, identityCookie)) {
    const name = `${org}@AdobeOrg`;
    const id =
      orgId === undefined || orgId === name ? decodeIdentity(value) : undefined;
    if (id) {
      found.push(`${name}:${clusters.get(org) ?? ""}:${id}`);
    }
  }
  return found.join(";");
};

const legacyIdentity = (orgId: string | undefined, cookies: string) => {
  const found: string[] = [];
  for (const { org, value } of matches(cookies, legacyCookie)) {
    const name = decodeURIComponent(org);
    const id =
      orgId === undefined || orgId === name
        ? legacyId.exec(value)?.groups?.id
        : undefined;
    if (id) {
      found.push(
        `${name}:${legacyRegion.exec(value)?.groups?.region ?? ""}:${id}`
      );
    }
  }
  return found.join(";");
};

/** Find the Experience Cloud ID as org:region:id, from the live service or its cookies. */
export const experienceId = (
  orgId: string | undefined,
  service: VisitorService | undefined
) => {
  if (service && orgId !== undefined) {
    try {
      const instance = service.getInstance(orgId);
      if (instance) {
        return `${orgId}:${instance.getLocationHint()}:${instance.getMarketingCloudVisitorID()}`;
      }
    } catch {
      // Fall back to the cookies when the service is not ready.
    }
  }
  const cookies = document.cookie;
  return edgeIdentity(orgId, cookies) || legacyIdentity(orgId, cookies);
};
