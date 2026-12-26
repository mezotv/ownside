import { isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { CUSTOM_PRODUCTS } from "./aliases.js";
import type { OptInSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import { EVENTS } from "./events.js";
import { recordsOf } from "./insider-object.js";
import type { Profile } from "./profile.js";
import type { Site } from "./site.js";

/** What a form in a campaign sends when a visitor submits it. */
export interface LeadForm {
  campaignId: string;
  email?: string;
  formData: Fields[];
  /** More pages of the same form follow. */
  isTemplateMultiPage?: boolean;
}

const optionsOf = (form: Fields[]) =>
  form.flatMap(({ options }) => recordsOf(options));
const text = (value: Value) => (isText(value) ? value.trim() : "");
const userOf = (form: Fields[]) => {
  const user: Fields = {};
  for (const option of optionsOf(form)) {
    if (option.inputType === "email") {
      user.email = text(option.text).toLowerCase();
    } else if (option.inputType === "tel") {
      user.phone_number = text(option.text);
    }
    const isAgreement =
      option.type === "checkbox" || option.type === "disclaimer";
    if (isAgreement && option.inputType !== "pixel-tracking-opt-in") {
      user.gdpr_optin = true;
    }
  }
  return user;
};
/** The consent register in Türkiye knows these fields as email fields. */
const forRegister = (form: Fields[]) =>
  form.map((field) => ({
    ...field,
    options: listOf(field.options).map((entry) => {
      const [option = {}] = recordsOf([entry]);
      return option.type === "disclaimer" ||
        option.inputType === "lead-collection-opt-in"
        ? { ...option, inputType: "email-opt-in" }
        : option;
    }),
  }));

/** Send forms of campaigns to Insider, if the campaign asks for that. */
export const followLeads = (
  site: Site,
  campaigns: Campaigns,
  profile: Profile
) => {
  const { bus, hosts, network, settings, signal, visitor } = site;
  if (site.flow.analyticsOnly) {
    return;
  }
  const partner = settings.partner.pName;
  const send = (path: string, payload: Fields, isRetry = false) => {
    network.postJson(
      `${hosts.carrier}v2/contact/${path}`,
      { ...payload, partner },
      { headers: { partner } },
      ({ ok }) => {
        if (!ok && !isRetry) {
          send(path, payload, true);
        }
      }
    );
  };
  const store = (form: LeadForm, settingsOf: OptInSettings, id: string) => {
    const person = { form_data: form.formData, insider_id: profile.leadId() };
    send("iys/send", { ...person, form_data: forRegister(form.formData) });
    send("ucd/insert-leads-attribute", person);
    if (settingsOf.clfn || settingsOf.ssi) {
      send("ucd/insert-leads-contact", {
        ...person,
        list_id: [settingsOf.clfn],
        ...(settingsOf.ssi && { static_segment_id: [settingsOf.ssi] }),
      });
    }
    const campaign = campaigns.get(id);
    if (!form.isTemplateMultiPage && campaign) {
      send("ucd/insert-leads-event", {
        ...person,
        camp_type: CUSTOM_PRODUCTS.includes(campaign.pa) ? 1 : 0,
        campaign_id: campaigns.variantOf(campaign),
        variant_id: campaigns.variantOf(campaign),
      });
    }
  };
  let latest: { form: LeadForm; optIn: OptInSettings } | undefined;
  bus.on<Value>(signal, EVENTS.unification, (id) => {
    if (id && latest) {
      store(latest.form, latest.optIn, String(id));
    }
  });
  bus.on<LeadForm>(signal, EVENTS.leadData, (form) => {
    const builder = campaigns.builderOf(form.campaignId);
    const optIn = builder && settings.campaignBuilders[builder]?.os;
    if (!optIn || !optIn.sutd) {
      return;
    }
    visitor.ensure();
    latest = { form, optIn };
    const user = userOf(form.formData);
    if (user.gdpr_optin) {
      const isTogether = campaigns.get(form.campaignId)?.inue ?? false;
      profile.submit({
        campaignId: form.campaignId,
        email: form.email,
        force: form.isTemplateMultiPage ?? false,
        separate: !isTogether,
        together: isTogether,
        user,
      });
    }
  });
};
