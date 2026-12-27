import { createClarity } from "@ownside/clarity";
import { createCloudflareWebAnalytics } from "@ownside/cloudflare-web-analytics";
import { createFullStory } from "@ownside/fullstory";
import { createHotjar } from "@ownside/hotjar";
import { createLogRocket } from "@ownside/logrocket";
import { createLuckyOrange } from "@ownside/lucky-orange";
import { createSentry } from "@ownside/sentry";
import { createVercelSpeedInsights } from "@ownside/vercel-speed-insights";

import { named, limited, properties } from "./adapter.js";
import type { Settings } from "./adapter.js";

export const clarity = (options: Settings<typeof createClarity>) =>
  named({
    account: options.projectId,
    name: "clarity",
    open: (consent) =>
      createClarity({ ...options, advertisingSync: false, consent }),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event }) => client.event(event),
  });

export const cloudflareWebAnalytics = (
  options: Settings<typeof createCloudflareWebAnalytics>
) =>
  limited({
    account: options.token,
    name: "cloudflare-web-analytics",
    open: (consent, _grants, vitals) =>
      createCloudflareWebAnalytics(
        { ...options, consent },
        vitals && vitals.enabled && vitals.measure
      ),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
  });

export const fullstory = (options: Settings<typeof createFullStory>) =>
  named({
    account: options.organization,
    name: "fullstory",
    open: (consent) => createFullStory({ ...options, consent }),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const hotjar = (options: Settings<typeof createHotjar>) =>
  named({
    account: options.siteId,
    countsFirstPage: true,
    name: "hotjar",
    open: (consent) => createHotjar({ ...options, consent }),
    page: (client) => client.stateChange(),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event }) => client.event(event),
  });

export const logrocket = (options: Settings<typeof createLogRocket>) =>
  named({
    account: options.appID,
    name: "logrocket",
    open: (consent) => createLogRocket({ ...options, consent }),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, { event, payload }) => client.track(event, payload),
  });

export const luckyOrange = (options: Settings<typeof createLuckyOrange>) =>
  named({
    account: options.siteId,
    name: "lucky-orange",
    open: (consent, _grants, vitals) =>
      createLuckyOrange({
        ...options,
        consent,
        measureVitals: vitals?.measure,
      }),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    send: (client, hit) => client.track(hit.event, properties(hit)),
  });

export const sentry = (options: Settings<typeof createSentry>) =>
  limited({
    account: options.dsn?.toString() ?? "site",
    name: "sentry",
    open: (consent, _grants, vitals) =>
      createSentry({ ...options, consent }, vitals?.measure),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
    rum({ sentry: api }, event) {
      // Native tracing owns vitals and its own sampling decision.
      if (event.name === "web_vitals") {
        const { metric, value, rating } = event.data;
        const client = api.getClient();
        // INP and streamed layout/paint spans can stand alone. Other metrics
        // need a pageload span, even with the WebVitals integration installed.
        if (
          client?.hub.tracer.enabled &&
          client.getIntegrationByName("WebVitals") &&
          (client.hasVitalPageLoad ||
            metric === "INP" ||
            (client.streaming && (metric === "CLS" || metric === "LCP")))
        ) {
          return;
        }
        api.metrics.distribution(`web_vitals.${metric}`, value, {
          attributes: { rating },
          unit: metric === "CLS" ? "none" : "millisecond",
        });
      } else if (event.name !== "runtime_error") {
        api.metrics.distribution(
          `${event.name}.duration`,
          event.data.duration_ms,
          { unit: "millisecond" }
        );
        if ("count" in event.data) {
          api.metrics.count(event.name, event.data.count);
        }
      }
    },
  });

export const vercelSpeedInsights = (
  options: Settings<typeof createVercelSpeedInsights> = {}
) =>
  limited({
    account:
      options.dsn ?? options.endpoint ?? "/_vercel/speed-insights/vitals",
    name: "vercel-speed-insights",
    open: (consent, _grants, vitals) =>
      createVercelSpeedInsights({ ...options, consent }, vitals?.measure),
    purpose: "measurement",
    refuse: (client) => client.consent(false),
  });
