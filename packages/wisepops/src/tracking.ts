import {
  fieldsOf,
  isPresent,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ActivityLog, ActivityType } from "./activity.js";
import type { Callbacks } from "./callbacks.js";
import { reportToGoogle } from "./google.js";
import { formType } from "./network.js";
import type { Network } from "./network.js";
import type { PageData } from "./page-data.js";
import { pageLanguage } from "./page.js";
import type { CampaignId, CampaignType } from "./session.js";
import { hostOf, service } from "./site.js";
import type { WisepopsSite } from "./site.js";
import type { State } from "./state.js";

export interface FormField {
  /** False for a value from an earlier step. */
  currentStep?: boolean;
  name: string;
  type?: string;
  value: string;
}
/** What the service answers to a conversion. */
export interface TrackResult {
  code: string;
  customText?: string;
  formSession: string;
  status: number;
}
export interface TrackFailure {
  errors: Value[];
  status: number;
}
export type TrackCallback = (
  result?: string | TrackFailure | TrackResult | null
) => void;
export interface TrackDetails extends Fields {
  is_control_group?: boolean;
  productId?: number | string;
  variantId?: number | string;
}

/** The kinds of event that the classic endpoint knows. */
type Kind = "c" | "d" | "e" | "g" | "p" | "s";
type SubmitKind = Extract<Kind, "e" | "p" | "s">;
const submitted = new Set(["e", "p", "s"]);
const counted = new Set(["c", "e", "p", "s"]);
const formTypes: Record<SubmitKind, string> = {
  e: "email",
  p: "phone",
  s: "survey",
};
const maxUrl = 1000;

const callbackOf = (kind: Kind) => {
  if (kind === "d") {
    return "wisepops.before-popup-display";
  }
  return kind === "c"
    ? "wisepops.after-tracked-click"
    : "wisepops.after-form-submit";
};
/** Optimizely Data Platform recognizes a visitor by this hidden field. */
const withOptimizelyId = (event: Fields) => {
  const id = hostOf(window).zaius?.VUID;
  const indexes = Object.keys(event).flatMap((key) => {
    const index = /^fields\[(?<index>\d+)\]/u.exec(key)?.groups?.index;
    return index === undefined ? [] : [Number(index)];
  });
  const known = Object.entries(event).some(
    ([key, value]) => key.endsWith("[tag]") && value === "vuid"
  );
  if (!id || !indexes.length || known) {
    return event;
  }
  const field = `fields[${Math.max(...indexes) + 1}]`;
  return {
    ...event,
    [`${field}[name]`]: "zaius_vuid",
    [`${field}[tag]`]: "vuid",
    [`${field}[type]`]: "hidden",
    [`${field}[value]`]: id,
  };
};
const failureIn = (status: number, answer: Fields): TrackFailure => ({
  errors: listOf(answer.errors),
  status,
});

interface Parts {
  activity: ActivityLog;
  callbacks: Callbacks;
  network: Network;
  pageData: PageData;
  site: WisepopsSite;
  state: State;
}

/** Report displays, clicks and form entries of campaigns. */
export const createTracking = ({
  activity,
  callbacks,
  network,
  pageData,
  site,
  state,
}: Parts) => {
  const converted = new Set<string>();
  const displayed = new Set<(id: CampaignId) => void>();
  const { history, properties, session } = state;

  const campaignKey = (popup: {
    campaignId?: CampaignId;
    id?: CampaignId;
    wisebrainId?: string;
  }) => {
    const known =
      popup.wisebrainId ??
      (popup.id === undefined ? undefined : pageData.wisebrain(popup.id));
    if (known) {
      return known;
    }
    if (popup.campaignId) {
      return `wisepops_c_${popup.campaignId}`;
    }
    return popup.id ? `wisepops_w_${popup.id}` : undefined;
  };
  const report = (type: ActivityType, details: Fields) => {
    const popup = fieldsOf(details.popup);
    // SAFETY: Every caller builds the popup record from campaign IDs.
    const { campaignId, id, wisebrainId } = popup as {
      campaignId?: CampaignId;
      id?: CampaignId;
      wisebrainId?: string;
    };
    const known =
      wisebrainId ?? (id === undefined ? undefined : pageData.wisebrain(id));
    activity.track(type, {
      channel: "POPUP",
      ...details,
      ...(details.popup && {
        campaignId: campaignKey({
          ...(campaignId === undefined ? undefined : { campaignId }),
          ...(id === undefined ? undefined : { id }),
          ...(wisebrainId === undefined ? undefined : { wisebrainId }),
        }),
        popup: { ...popup, ...(known && { wisebrainId: known }) },
      }),
    });
  };
  /** Mark repeated conversions of one campaign on this page. */
  const markRepeat = (kind: Kind, id: CampaignId | undefined): Fields => {
    if (id === undefined) {
      return {};
    }
    const key = String(id);
    if (kind === "d") {
      converted.delete(key);
    }
    if (!counted.has(kind)) {
      return {};
    }
    const repeated = converted.has(key);
    converted.add(key);
    return repeated ? { tc: "1" } : {};
  };
  const deliver = async (event: Fields, done: TrackCallback) => {
    const query = new URLSearchParams();
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(event)) {
      if (name === "e" || name === "p") {
        query.append(name, String(value));
      } else if (value !== undefined) {
        body.append(name, String(value));
      }
    }
    query.append("site", site.siteId);
    const url = `${service}/_.gif?${query}`;
    const wantsAnswer =
      event.form_session !== undefined || event.discount_block_id !== undefined;
    if (!wantsAnswer && network.beacon(url, body)) {
      done();
      return;
    }
    const response = await network.fetch(url, {
      body,
      headers: formType,
      method: "POST",
    });
    const answer = parseFields(await response.text()) ?? {};
    if (answer.success === false) {
      const failure = failureIn(response.status, answer);
      done(failure);
      throw new Error("Wisepops refused the event", { cause: failure });
    }
    const code = textOf(answer.code) ?? "";
    const customText = textOf(answer.customText);
    if (code && event.form_session === undefined) {
      done(code);
    }
    done({
      code,
      ...(customText === undefined ? undefined : { customText }),
      formSession: textOf(answer.formSession) ?? "",
      status: 200,
    });
  };
  const eventDetails = (
    kind: Kind,
    id: CampaignId | undefined,
    {
      details,
      fields,
      repeat,
    }: {
      details: TrackDetails;
      fields: FormField[];
      repeat: Fields;
    }
  ): Fields => {
    const elements = fields
      .filter(
        ({ currentStep, name, value }) => currentStep !== false && name && value
      )
      .map(({ name }) => name);
    return {
      event: callbackOf(kind),
      is_control_group: details.is_control_group,
      location: pageData.location(),
      popup: { id },
      productId: details.productId,
      properties: properties.all(),
      tc: repeat.tc,
      variantId: details.variantId,
      ...(fields.some(({ currentStep }) => currentStep !== false) && {
        elements,
      }),
    };
  };
  const send = async (
    kind: Kind,
    {
      details = {},
      done = () => null,
      event = {},
      fields = [],
      id,
      silent = false,
    }: {
      details?: TrackDetails | undefined;
      done?: TrackCallback | undefined;
      event?: Fields;
      fields?: FormField[];
      id?: CampaignId;
      silent?: boolean | undefined;
    }
  ) => {
    let repeat: Fields = {};
    if (!silent) {
      const { testIp } = session.data();
      const complete = {
        e: kind,
        ...(id !== undefined && { p: id }),
        ...event,
        ...(testIp && { ip: testIp }),
      };
      repeat = markRepeat(kind, id);
      try {
        await deliver(
          {
            ...(submitted.has(kind) ? withOptimizelyId(complete) : complete),
            url: location.href.slice(0, maxUrl),
            ...repeat,
          },
          done
        );
      } catch {
        return;
      }
    }
    if (kind !== "g") {
      report(
        kind === "d" ? "IMPRESSION" : "ENGAGEMENT",
        eventDetails(kind, id, { details, fields, repeat })
      );
    }
  };
  /** Record a display without telling Google Analytics. */
  const count = (
    id: CampaignId,
    options: {
      details?: TrackDetails | undefined;
      done?: TrackCallback | undefined;
      silent?: boolean;
      type?: CampaignType | undefined;
    } = {}
  ) => {
    history.setDisplayed(id);
    session.setDisplayed(id, options.type ?? "popup");
    for (const listener of displayed) {
      listener(id);
    }
    send("d", { ...options, id });
  };
  const submit =
    (kind: SubmitKind) =>
    (
      id: CampaignId,
      label: string,
      email: string | null | undefined,
      fields: FormField[] = [],
      done?: TrackCallback,
      captcha?: string | null,
      discountBlock?: CampaignId | null,
      extra: Fields = {}
    ) => {
      if (
        !history.setConverted(id) ||
        !(extra.bis || history.setSubscribed(id))
      ) {
        return;
      }
      reportToGoogle("wisepops_form_submit", {
        form_type: formTypes[kind],
        label,
      });
      const isEmail = ({ name, type }: FormField) =>
        type === "email" && name === "email";
      const complete = fields.map((field) =>
        email && isEmail(field) ? { ...field, value: email } : field
      );
      if (email && !complete.some(isEmail)) {
        complete.unshift({
          currentStep: true,
          name: "email",
          type: "email",
          value: email,
        });
      }
      const language = pageLanguage();
      const event: Fields = {
        ...extra,
        ...(language && { loc: language }),
        ...(captcha && { recaptcha_token: captcha }),
        ...(discountBlock && { discount_block_id: discountBlock }),
      };
      for (const [index, field] of complete.entries()) {
        const key = `fields[${index}]`;
        event[`${key}[name]`] = field.name;
        event[`${key}[value]`] = field.value;
        event[`${key}[currentStep]`] = String(field.currentStep !== false);
        if (isPresent(field.type)) {
          event[`${key}[type]`] = field.type;
        }
      }
      send(kind, { done, event, fields: complete, id });
    };
  callbacks.attach(
    "before-tab-display",
    ({ detail, type }) => {
      report("EXPOSURE", {
        event: type,
        is_control_group: detail.is_control_group,
        location: detail.location,
        popup: {
          campaignId: detail.popup?.campaignId,
          id: detail.popup?.id,
          wisebrainId: detail.popup?.wisebrainId,
        },
        properties: detail.properties,
        // The original serializes the element, which leaves an empty record.
        target: {},
      });
    },
    undefined,
    { passive: true }
  );

  return {
    click(
      id: CampaignId,
      label: string,
      done?: TrackCallback,
      details?: TrackDetails
    ) {
      if (history.setConverted(id)) {
        reportToGoogle("wisepops_click", { label });
        send("c", { details, done, id });
      }
    },
    count,
    display(
      id: CampaignId,
      label: string,
      done?: TrackCallback,
      type?: CampaignType
    ) {
      count(id, { done, type });
      reportToGoogle("wisepops_display", { label });
    },
    /** Send a conversion to the campaign that the visitor saw last. */
    goal(name: string | null, revenue: number | null) {
      const shown = history.lastDisplayed();
      const last = history.lastConverted();
      if (!shown && !last) {
        return;
      }
      send("g", {
        event: {
          ...(name && { n: name }),
          ...(revenue && { r: revenue }),
          ...(shown && { dd: new Date(shown[1]).toJSON(), pd: shown[0] }),
          ...(last && { dc: new Date(last[1]).toJSON(), pc: last[0] }),
        },
      });
    },
    onDisplay(listener: (id: CampaignId) => void) {
      displayed.add(listener);
    },
    phone: submit("p"),
    signup: submit("e"),
    survey: submit("s"),
  };
};
export type Tracking = ReturnType<typeof createTracking>;
