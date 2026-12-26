import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { areaOf } from "./countries.js";

/** Whether one consent source allows storage. Undefined means that it has no opinion. */
export type Decision = "DENIED" | "GRANTED" | undefined;

// Amazon's entry in the IAB Global Vendor List, and the purpose for storage.
const amazonVendor = 793;
const storagePurpose = 1;
const blocking = new Set<Value>([0, 2]);

const targeted = ["SaleOptOut", "TargetedAdvertisingOptOut"];
const sections = new Map([
  [6, { fields: ["OptOutSale"], name: "uspv1" }],
  [
    7,
    {
      fields: ["SaleOptOut", "SharingOptOut", "TargetedAdvertisingOptOut"],
      name: "usnat",
    },
  ],
  [8, { fields: ["SaleOptOut", "SharingOptOut"], name: "usca" }],
  ...[
    "usva",
    "usco",
    "usut",
    "usct",
    "usfl",
    "usmt",
    "usor",
    "ustx",
    "usde",
    "usia",
    "usne",
    "usnh",
    "usnj",
    "ustn",
  ].map((name, index) => [index + 9, { fields: targeted, name }] as const),
]);
const europeanSection = 2;
const canadianSection = 5;
const noSection = -1;

const either = (granted: boolean): Decision => (granted ? "GRANTED" : "DENIED");
/** One denial decides. Otherwise one grant does. */
const combine = (decisions: Decision[]): Decision => {
  if (decisions.includes("DENIED")) {
    return "DENIED";
  }
  return decisions.includes("GRANTED") ? "GRANTED" : undefined;
};

const status = (value: Value): Decision => {
  if (value === true || value === false) {
    return either(value);
  }
  const text = textOf(value)?.toUpperCase();
  return text === "GRANTED" || text === "DENIED" ? text : undefined;
};
export interface AmazonDecisions {
  storage: Decision;
  userData: Decision;
}
export const amazonDecisions = (consent: Value): AmazonDecisions => {
  const format = fieldsOf(fieldsOf(consent).amazonConsentFormat);
  return {
    storage: status(format.amznAdStorage),
    userData: status(format.amznUserData),
  };
};

/** Read the answer of an IAB TCF v2 consent platform. */
export const tcfDecision = (data: Fields): Decision => {
  if (data.gdprApplies !== true) {
    return;
  }
  const purposes = fieldsOf(fieldsOf(data.purpose).consents);
  const vendors = fieldsOf(fieldsOf(data.vendor).consents);
  const restrictions = fieldsOf(fieldsOf(data.publisher).restrictions);
  const restriction = fieldsOf(restrictions[storagePurpose])[amazonVendor];
  return either(
    purposes[storagePurpose] === true &&
      vendors[amazonVendor] === true &&
      !blocking.has(restriction)
  );
};

const optOut = (section: Value, fields: string[]): Decision => {
  if (!isFields(section)) {
    return "DENIED";
  }
  let out = section.Gpc === true;
  for (const name of fields) {
    const value = section[name];
    const legacy = name === "OptOutSale";
    const answer = legacy ? textOf(value)?.toUpperCase() : value;
    const valid: Value[] = legacy ? ["Y", "N", "-"] : [0, 1, 2];
    if (!valid.includes(answer)) {
      return "DENIED";
    }
    out ||= answer === (legacy ? "Y" : 1);
  }
  return either(!out);
};
const europeanAnswer = (section: Value): Decision => {
  if (!isFields(section)) {
    return "DENIED";
  }
  const restricted = listOf(section.PublisherRestrictions).some((entry) => {
    const { ids, key, type } = fieldsOf(entry);
    return (
      key === storagePurpose &&
      blocking.has(type) &&
      listOf(ids).includes(amazonVendor)
    );
  });
  return either(
    listOf(section.PurposeConsents)[storagePurpose - 1] === true &&
      listOf(section.VendorConsents).includes(amazonVendor) &&
      !restricted
  );
};

export interface GppDecisions {
  european: Decision;
  unitedStates: Decision;
}
/** Read the parsed sections of an IAB GPP consent platform. */
export const gppDecisions = (
  ping: Fields,
  tcfPresent: boolean
): GppDecisions => {
  const applicable = listOf(ping.applicableSections).map(Number);
  if (applicable.includes(noSection)) {
    return {
      european: undefined,
      unitedStates: applicable.length > 1 ? "DENIED" : undefined,
    };
  }
  const parsed = fieldsOf(ping.parsedSections);
  const section = (name: string): Value => {
    const value = parsed[name];
    return Array.isArray(value)
      ? Object.assign({}, ...value.filter(isFields))
      : value;
  };
  let european: Decision;
  const states: Decision[] = [];
  for (const id of applicable) {
    const rule = sections.get(id);
    if (id === europeanSection) {
      european = tcfPresent ? european : europeanAnswer(section("tcfeuv2"));
    } else if (id !== canadianSection) {
      states.push(rule ? optOut(section(rule.name), rule.fields) : "DENIED");
    }
  }
  return { european, unitedStates: combine(states) };
};

export interface Signals {
  amazon: AmazonDecisions | undefined;
  countries: (string | undefined)[];
  gpp: GppDecisions | undefined;
  tcf: Decision;
}
/** Decide whether the session cookie may exist. Unknown and European visitors must opt in. */
export const allowsStorage = ({ amazon, countries, gpp, tcf }: Signals) => {
  if (amazon?.storage === "DENIED" || amazon?.userData === "DENIED") {
    return false;
  }
  const area = areaOf(countries);
  const complete = area === "other" || amazon?.userData === "GRANTED";
  const states = gpp?.unitedStates;
  const decision = combine([
    complete ? amazon?.storage : undefined,
    tcf,
    // A right to opt out in the United States is no opt-in for Europe.
    area === "consent-first" && states === "GRANTED" ? undefined : states,
    gpp?.european,
  ]);
  return decision ? decision === "GRANTED" : area === "other";
};

export const isFilledText = (value: Value): value is string =>
  isText(value) && value.length > 0;
