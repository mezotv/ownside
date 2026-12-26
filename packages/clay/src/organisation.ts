import { quietly } from "@ownside/core/async";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const key = "spotter_data";

type Gtag = (command: string, name: string, details: Fields) => void;
export type SpotterCallback = (visitor: Fields) => void;
interface Host extends Window {
  SpotterSettings?: { callback?: SpotterCallback };
  dataLayer?: Value[];
  gtag?: Gtag;
}

/** Describe the company in the format of Snitcher's older Spotter script. */
const describe = (answer: Fields): Fields => {
  if (!answer.success) {
    return { type: "isp" };
  }
  const company = fieldsOf(answer.data);
  const address = fieldsOf(company.address);
  const profiles = Array.isArray(company.profiles)
    ? Object.fromEntries(
        company.profiles.map((profile) => [
          String(fieldsOf(profile).name),
          profile,
        ])
      )
    : company.profiles;
  return {
    company: {
      description: "",
      domain: company.website,
      emails: [company.email],
      employee_range: company.size,
      founded_year: company.founded,
      geo: {
        ...address,
        // The original swaps these two as well, and pages may rely on it.
        country_code: address.state,
        gps: { lat: address.latitude, lon: address.longitude },
        state_code: address.country,
        street_name: address.street,
      },
      id: company.uuid,
      industry: company.industry,
      location: `${String(address.city)}, ${String(address.country)}`,
      name: company.name,
      phones: [company.phone],
      profiles,
    },
    domain: company.website,
    ip: "",
    type: "business",
  };
};
const valueAt = (source: Fields, path: string) => {
  let value: Value = source;
  for (const name of path.split(".")) {
    value = isFields(value) ? value[name] : undefined;
  }
  return value;
};

interface OrganisationOptions {
  deviceId: () => string;
  endpoint: string;
  failed: (error: Error, context: string) => void;
  /** Whether the address of this page may be sent. */
  isAllowed: () => boolean;
  siteId: string;
  warn: (message: string) => void;
}
/** Ask Clay which company the visitor's network belongs to. */
export const organisationLookup = (
  signal: AbortSignal,
  { deviceId, endpoint, failed, isAllowed, siteId, warn }: OrganisationOptions
) => {
  const host: Host = window;
  const receive = host.SpotterSettings?.callback;
  const anonymousId = deviceId();

  const lookup = async () => {
    const known = parseFields(readStorage("sessionStorage", key));
    if (known) {
      return known;
    }
    if (!isAllowed()) {
      return;
    }
    const response = await quietly(
      fetch(`${endpoint}/bp/${siteId}/organisation`, {
        body: JSON.stringify({ anonymous_id: anonymousId, url: location.href }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal,
      })
    );
    if (!response?.ok) {
      warn("The company lookup failed");
      return;
    }
    const answer = await quietly(response.text());
    const found = parseFields(answer);
    if (found && !signal.aborted) {
      writeStorage("sessionStorage", key, JSON.stringify(found));
    }
    return found;
  };

  const report = (measurementId: string, dimensions: Fields) => {
    host.dataLayer ??= [];
    const { dataLayer } = host;
    const send: Gtag = host.gtag ?? ((...call) => dataLayer.push(call));
    send("set", "user_properties", dimensions);
    send("event", "Spotter Enriched", {
      ...dimensions,
      event_category: "Spotter",
      non_interaction: true,
      send_to: measurementId,
      user_properties: { ...dimensions },
    });
  };
  const attempt = (context: string, task: () => void) => {
    try {
      task();
    } catch (error) {
      failed(
        error instanceof Error ? error : new Error(String(error)),
        context
      );
    }
  };
  return {
    lookup,
    /** Pass the company to the page's callback and to connected Google Analytics properties. */
    async share(integration: Value) {
      const connections = listOf(fieldsOf(integration).connections).map(
        fieldsOf
      );
      if (!receive && connections.length === 0) {
        return;
      }
      const answer = await lookup();
      if (!answer || signal.aborted) {
        return;
      }
      const visitor = describe(answer);
      attempt("spotter.legacy-callback", () => receive?.(visitor));
      if (!answer.success) {
        return;
      }
      attempt("spotter.ga4-sync", () => {
        const sent = new Set<string>();
        for (const { mappings, measurementId } of connections) {
          if (!isText(measurementId) || sent.has(measurementId)) {
            continue;
          }
          sent.add(measurementId);
          const dimensions = listOf(mappings).map((entry) => {
            const { attribute, dimension, fallback_value } = fieldsOf(entry);
            const value = valueAt(visitor, String(attribute));
            return [String(dimension), value || fallback_value];
          });
          report(measurementId, Object.fromEntries(dimensions));
        }
      });
    },
  };
};
export const forgetOrganisation = () => {
  writeStorage("sessionStorage", key, null);
};
