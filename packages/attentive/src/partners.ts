import { writeStorage } from "@ownside/core/storage";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { CreativeMessage } from "./creative-message.js";
import type { AttentiveSettings } from "./settings.js";

interface GoogleTracker {
  send: (hit: string, category: string, action: string, fields: Fields) => void;
}
interface GoogleAnalytics {
  (ready: () => void): void;
  getAll?: () => GoogleTracker[];
}

/** Tools that other scripts put on the page. Each one may be missing. */
export interface PartnerPage {
  _learnq?: { push: (entry: [string, Fields]) => void };
  dataLayer?: Fields[];
  fbq?: (command: string, event: string, fields: Fields) => void;
  ga?: GoogleAnalytics;
  geq?: { suppress: () => void };
  gtag?: (command: string, event: string, fields: Fields) => void;
  Northbeam?: {
    fireCustomGoal: (name: string, fields: Fields) => void;
    fireEmailCaptureEvent: (email: string, source: string) => void;
    identify: (kind: string, value: string) => void;
  };
  ometria?: { identify?: (email: string) => void };
  sd?: {
    identify: (id: string, fields: Fields) => void;
    track: (event: string, fields: Fields) => void;
  };
}

// SAFETY: Every member is optional and is checked before use.
const partners = () => window as PartnerPage & Window;

const quietly = (task: () => void) => {
  try {
    task();
  } catch {
    // Another vendor's failure must not stop the creative.
  }
};
const compact = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  );

/** Hand an email address to the tools that the account connected. */
export const shareEmail = (
  settings: AttentiveSettings,
  { creativeId, email }: CreativeMessage
) => {
  if (!email) {
    return;
  }
  const page = partners();
  const tasks: [boolean | string | undefined, () => void][] = [
    [settings.klv, () => page._learnq?.push(["identify", { $email: email }])],
    [
      settings.wpm,
      () => window.postMessage({ func: "wrPush", message: email }, "*"),
    ],
    [settings.ges === "1", () => page.geq?.suppress()],
    [settings.oma === "1", () => page.ometria?.identify?.(email)],
    [
      settings.lcses,
      () => writeStorage("localStorage", "_attn_", JSON.stringify({ email })),
    ],
    [
      settings.nbes === "1",
      () => page.Northbeam?.fireEmailCaptureEvent(email, "Attentive"),
    ],
    [
      settings.sdes === "1",
      () => {
        page.sd?.identify("", { email });
        page.sd?.track("registration", { email, properties: { creativeId } });
      },
    ],
  ];
  for (const [enabled, task] of tasks) {
    if (enabled) {
      quietly(task);
    }
  }
};

export const sharePhone = (
  settings: AttentiveSettings,
  { creativeId, phone }: CreativeMessage
) => {
  if (!phone) {
    return;
  }
  const { Northbeam: northbeam, sd } = partners();
  if (settings.nbj === "1") {
    quietly(() => {
      northbeam?.identify("phone", phone);
      northbeam?.fireCustomGoal("phone_capture", {});
    });
  }
  if (settings.sdj === "1") {
    quietly(() => {
      sd?.identify("", { phone_number: phone });
      sd?.track("registration", {
        phone_number: phone,
        properties: { creativeId },
      });
    });
  }
};

const steps = {
  CLOSE: "close",
  EMAIL_LEAD: "submitEmail",
  EXPAND: "expand",
  IMPRESSION: "impression",
  LEAD: "submitSMS",
};
const facebookSteps = {
  CLOSE: "Close",
  EMAIL_LEAD: "Contact",
  EXPAND: "Expand",
  IMPRESSION: "ViewContent",
  LEAD: "Lead",
};
type Step = keyof typeof steps;
const isStep = (action: string): action is Step => action in steps;

interface Report {
  category: string | undefined;
  closeType: string | undefined;
  creativeId: Fields[string];
  email: string | undefined;
  name: string;
  passive: boolean;
}
const sendUniversal = (
  { ga, gtag }: PartnerPage,
  { category, closeType, creativeId, email, name, passive }: Report
) => {
  if (ga) {
    ga(() => {
      const [tracker] = ga.getAll?.() ?? [];
      tracker?.send(
        "event",
        category || "Attentive",
        name,
        compact({
          dimension1: email,
          dimension2: closeType,
          eventLabel: creativeId,
          nonInteraction: passive,
        })
      );
    });
  } else {
    gtag?.(
      "event",
      name,
      compact({
        dimension1: email,
        dimension2: closeType,
        event_category: category,
        event_label: creativeId,
        non_interaction: passive,
      })
    );
  }
};
const sendGoogle = (
  { dataLayer, gtag }: PartnerPage,
  { creativeId, email, name }: Report
) => {
  const fields = compact({
    creative_id: creativeId,
    email,
    source: "Attentive",
  });
  if (gtag) {
    gtag("event", name, fields);
  } else {
    dataLayer?.push({ event: name, ...fields });
  }
};

/** Report a step to the analytics tools that the creative names. */
export const shareStep = (message: CreativeMessage) => {
  const page = partners();
  const { action, closeType, creativeId, email, phone } = message;
  if (!isStep(action)) {
    return;
  }
  for (const [tool, value] of Object.entries(
    fieldsOf(message.thirdPartyAnalytics)
  )) {
    const { enabled, eventCategory, eventOptions, reportCreative } =
      fieldsOf(value);
    const own = fieldsOf(fieldsOf(eventOptions)[action]);
    const names = tool === "FACEBOOK_PIXEL" ? facebookSteps : steps;
    const report: Report = {
      category: textOf(eventCategory),
      closeType,
      creativeId: reportCreative ? creativeId : undefined,
      email: own.reportEmail ? email : undefined,
      name: textOf(own.name) || names[action],
      passive: action === "IMPRESSION",
    };
    if (enabled) {
      quietly(() => {
        if (tool === "GOOGLE_ANALYTICS_4") {
          sendGoogle(page, report);
        } else if (tool === "GOOGLE_ANALYTICS") {
          sendUniversal(page, report);
        } else if (tool === "FACEBOOK_PIXEL") {
          page.fbq?.(
            "track",
            report.name,
            compact({
              closeType,
              creativeId: report.creativeId,
              email: report.email,
            })
          );
        } else if (tool === "NORTHBEAM_PIXEL" && isPresent(page.Northbeam)) {
          if (action === "EMAIL_LEAD" && email) {
            page.Northbeam.fireEmailCaptureEvent(email, "Attentive");
          } else if (action === "LEAD" && phone) {
            page.Northbeam.fireCustomGoal(`phone_capture: ${phone}`, {});
          }
        }
      });
    }
  }
};
