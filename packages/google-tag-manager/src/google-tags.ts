import { readEcommerce } from "./ecommerce.js";
import type { Model, Moment } from "./model.js";
import {
  givenText,
  googleParameters,
  isTrue,
  listOf,
  recordOf,
  textOf,
} from "./values.js";
import type { GoogleParameters, LayerRecord, LayerValue } from "./values.js";

/** What to look for on the page. */
export interface ContactSearch {
  /** Names, country and postcode in form fields. */
  address?: boolean;
  email?: boolean;
  /** Leave out fields inside elements that match these selectors. */
  exclude?: readonly string[];
  phone?: boolean;
}
/** Commands for the destinations of one container. */
export interface ContainerCommands {
  config: (target: string, parameters?: GoogleParameters) => void;
  /** The numbers tell which formats of ecommerce data a tag has read. */
  event: (
    target: string,
    name: string,
    parameters?: GoogleParameters,
    usage?: readonly number[]
  ) => void;
  /** Contact details on the page, in the form of `user_data`. */
  findContacts: (search: ContactSearch) => GoogleParameters;
  linkConversions: (parameters?: GoogleParameters) => void;
  /** Send contact details to an advertising account without a conversion. */
  sendContacts: (target: string, parameters?: GoogleParameters) => void;
}
export interface GoogleTagContext {
  commands: ContainerCommands;
  model: Model;
  /** The event that fired the tag. */
  moment: Moment;
}
type GoogleTag = (settings: LayerRecord, context: GoogleTagContext) => boolean;

const tableOf = (value: LayerValue, key: string, name: string): LayerRecord =>
  Object.fromEntries(
    listOf(value)
      .map((row) => recordOf(row))
      .filter((row) => row[key] !== undefined)
      .map((row) => [givenText(row[key]), row[name]])
  );
const flags = [
  "allow_ad_personalization_signals",
  "allow_google_signals",
  "cookie_update",
  "ignore_referrer",
  "update",
  "first_party_collection",
  "send_page_view",
  "server_container_3p_enrichment",
];
const numbers = [
  "cookie_expires",
  "event_timeout",
  "session_duration",
  "session_engaged_time",
  "engagement_time_msec",
];
/** Exports keep all values as text. Some fields need another type. */
const withTypes = (given: LayerRecord): LayerRecord => {
  const fields = { ...given };
  for (const name of flags) {
    const value = fields[name];
    if (name in fields && !(name === "first_party_collection" && !value)) {
      fields[name] = textOf(value).toLowerCase() !== "false" && Boolean(value);
    }
  }
  for (const name of numbers) {
    if (name in fields) {
      fields[name] = Number(fields[name]);
    }
  }
  return fields;
};
/** Settings variables hold a table of their own. */
const variableOf = (value: LayerValue, table: string) => {
  const given = recordOf(value);
  return table in given
    ? tableOf(given[table], "parameter", "parameterValue")
    : given;
};
const withProperties = (fields: LayerRecord, rows: LayerValue): LayerRecord => {
  const added = tableOf(rows, "name", "value");
  return Object.keys(added).length > 0 || fields.user_properties
    ? {
        ...fields,
        user_properties: { ...recordOf(fields.user_properties), ...added },
      }
    : fields;
};

const configure: GoogleTag = (settings, { commands }) => {
  const id = settings.tagId ?? settings.measurementId;
  const target = givenText(id);
  if (!target.includes("-")) {
    return false;
  }
  const shared = variableOf(
    settings.configSettingsVariable,
    "configSettingsTable"
  );
  const events = variableOf(
    settings.eventSettingsVariable,
    "eventSettingsTable"
  );
  const fields = {
    ...shared,
    ...tableOf(settings.configSettingsTable, "parameter", "parameterValue"),
    ...tableOf(settings.fieldsToSet, "name", "value"),
    ...events,
    ...tableOf(settings.eventSettingsTable, "parameter", "parameterValue"),
    ...(settings.sendPageView !== undefined && {
      send_page_view: settings.sendPageView,
    }),
    ...(isTrue(settings.enableSendToServerContainer) && {
      server_container_url: settings.serverContainerUrl,
    }),
  };
  const parameters = withTypes(withProperties(fields, settings.userProperties));
  commands.config(target, googleParameters(parameters));
  return true;
};

const sendEvent: GoogleTag = (settings, { commands, moment }) => {
  const target =
    givenText(settings.measurementIdOverride) ||
    givenText(settings.measurementId);
  const name = givenText(settings.eventName);
  if (!target.startsWith("G-") || !name) {
    return false;
  }
  const { userDataVariable: contacts } = settings;
  const ecommerce = isTrue(settings.sendEcommerceData)
    ? readEcommerce(name, settings, moment)
    : undefined;
  const fields = {
    ...ecommerce?.fields,
    ...variableOf(settings.eventSettingsVariable, "eventSettingsTable"),
    ...tableOf(settings.eventSettingsTable, "parameter", "parameterValue"),
    ...tableOf(settings.eventParameters, "name", "value"),
    ...(contacts && { user_data: contacts }),
  };
  const parameters = withTypes(withProperties(fields, settings.userProperties));
  commands.event(target, name, googleParameters(parameters), ecommerce?.usage);
  return true;
};

/** Parameters that a tag shares with others through an event settings variable. */
const sharedFields = (settings: LayerRecord): LayerRecord =>
  withTypes({
    ...variableOf(settings.eventSettingsVariable, "eventSettingsTable"),
    ...tableOf(settings.eventSettingsTable, "parameter", "parameterValue"),
  });
/** An empty field of a tag leaves the shared parameter as it is. */
const chosen = (value: LayerValue, shared: LayerValue): LayerValue =>
  value === undefined || value === "" ? shared : value;

/** What all advertising tags pass on. The keys count even without a value. */
const advertising = (settings: LayerRecord, model: Model): LayerRecord => {
  const prefix = chosen(
    settings.conversionCookiePrefix,
    sharedFields(settings).conversion_cookie_prefix
  );
  return {
    ads_data_redaction: model.get("ads_data_redaction"),
    conversion_cookie_prefix: prefix === "_gcl" ? undefined : prefix,
    conversion_linker:
      settings.enableConversionLinker === undefined ||
      isTrue(settings.enableConversionLinker),
    ...(isTrue(settings.rdp) && { restricted_data_processing: true }),
    ...(settings.transportUrl && { transport_url: settings.transportUrl }),
  };
};

interface Choice {
  /** Names of the parameters, each with the value from the tag. */
  names: readonly (readonly [string, LayerValue])[];
  shared: LayerRecord;
  source?: LayerValue;
}
/** Values come from the tag or from the data layer under Google's names. */
const choose = (model: Model, { names, shared, source }: Choice): LayerRecord =>
  Object.fromEntries(
    names.flatMap(([name, value]) => {
      const found =
        source === "DATA_LAYER" ? model.get(name) : chosen(value, shared[name]);
      return found === undefined || found === null
        ? []
        : [[name, found] as const];
    })
  );
const conversionDetails = (
  settings: LayerRecord,
  shared: LayerRecord,
  model: Model
): LayerRecord => ({
  ...(isTrue(settings.enableProductReporting) &&
    choose(model, {
      names: [
        ["aw_merchant_id", settings.awMerchantId],
        ["aw_feed_country", settings.awFeedCountry],
        ["aw_feed_language", settings.awFeedLanguage],
        ["merchant_id", settings.awMerchantId],
        ["merchant_feed_label", settings.awFeedCountry],
        ["merchant_feed_language", settings.awFeedLanguage],
        ["discount", settings.discount],
        ["items", settings.items],
      ],
      shared,
      source: settings.productReportingDataSource,
    })),
  ...(isTrue(settings.enableShippingData) &&
    choose(model, {
      names: [
        ["country", settings.deliveryCountry],
        ["delivery_postal_code", settings.deliveryPostalCode],
        ["estimated_delivery_date", settings.estimatedDeliveryDate],
        ["shipping", settings.shippingFee],
      ],
      shared,
    })),
  ...(isTrue(settings.enableNewCustomerReporting) &&
    choose(model, {
      names: [
        ["new_customer", settings.awNewCustomer],
        ["customer_lifetime_value", settings.awCustomerLTV],
        ...(isTrue(settings.enableCustomerLifecycleReporting)
          ? [["customer_type", settings.awCustomerType] as const]
          : []),
      ],
      shared,
      source: settings.newCustomerReportingDataSource,
    })),
});
const accountOf = (settings: LayerRecord) =>
  givenText(settings.conversionId).replace(/^AW-/iu, "");
const sendConversion: GoogleTag = (settings, { commands, model }) => {
  const id = accountOf(settings);
  if (!id) {
    return false;
  }
  const label = givenText(settings.conversionLabel);
  const shared = sharedFields(settings);
  const { enhancedConversionObject } = settings;
  const contacts =
    settings.cssProvidedEnhancedConversionValue || enhancedConversionObject;
  const fields = {
    ...shared,
    ...advertising(settings, model),
    currency: chosen(settings.currencyCode, shared.currency),
    transaction_id: chosen(settings.orderId, shared.transaction_id),
    value: chosen(settings.conversionValue, shared.value) || 0,
    ...(isTrue(settings.enableCustomParams) &&
      tableOf(settings.customVariables, "varName", "value")),
    ...conversionDetails(settings, shared, model),
    ...(contacts && { user_data: contacts }),
  };
  commands.event(
    `AW-${id}${label && `/${label}`}`,
    "conversion",
    googleParameters(fields)
  );
  return true;
};

/** Contact details for enhanced conversions, apart from a conversion. */
const sendUserData: GoogleTag = (settings, { commands }) => {
  const id = accountOf(settings);
  if (!id) {
    return false;
  }
  const {
    cookie_prefix: sharedPrefix,
    user_data: sharedContacts,
    ...shared
  } = sharedFields(settings);
  const prefix = chosen(
    givenText(settings.conversionCookiePrefix).trim(),
    sharedPrefix
  );
  const own = recordOf(settings.userDataVariable);
  const fields = {
    ...shared,
    ...(prefix && prefix !== "_gcl" && { cookie_prefix: prefix }),
    user_data: Object.keys(own).length > 0 ? own : recordOf(sharedContacts),
  };
  commands.sendContacts(`AW-${id}`, googleParameters(fields));
  return true;
};

const sendRemarketing: GoogleTag = (settings, { commands, model }) => {
  const id = accountOf(settings);
  if (!id) {
    return false;
  }
  const label = givenText(settings.conversionLabel);
  const shared = sharedFields(settings);
  const isUserSpecified = settings.customParamsFormat === "USER_SPECIFIED";
  const custom = isUserSpecified
    ? tableOf(settings.customParams, "key", "value")
    : recordOf(
        settings.customParamsFormat === "DATA_LAYER"
          ? settings.dataLayerVariable
          : undefined
      );
  const fields = {
    ...shared,
    ...custom,
    ...advertising(settings, model),
    aw_remarketing_only: true,
    ...(isTrue(settings.enableDynamicRemarketing) && {
      items: chosen(settings.eventItems, shared.items),
      value: chosen(settings.eventValue, shared.value),
    }),
    user_id: chosen(settings.userId, shared.user_id),
  };
  commands.event(
    `AW-${id}${label && `/${label}`}`,
    givenText(settings.eventName),
    googleParameters(fields)
  );
  return true;
};

const methods = new Map([
  ["ITEM_SOLD", "items_sold"],
  ["SESSION", "per_session"],
  ["TRANSACTIONS", "transactions"],
  ["UNIQUE", "unique"],
]);
const productFields = new Map([
  ["a", "accountId"],
  ["c", "country"],
  ["i", "id"],
  ["l", "language"],
  ["p", "price"],
  ["q", "quantity"],
]);
/** Products can be written as text: "i1:id|p1:price|q1:quantity". */
const parseProducts = (text: string) => {
  const items = new Map<string, LayerRecord>();
  for (const part of text.split("|")) {
    const {
      key = "",
      position = "",
      value = "",
    } = /^(?<key>[a-z])(?<position>\d+)(?::(?<value>[^:]*))?/u.exec(part)
      ?.groups ?? {};
    const name = productFields.get(key);
    if (name) {
      const added = Object.fromEntries([[name, encodeURIComponent(value)]]);
      items.set(position, { ...items.get(position), ...added });
    }
  }
  return [...items]
    .toSorted(([left], [right]) => Number(left) - Number(right))
    .map(([, item]) => item);
};
const productsOf = (settings: LayerRecord, model: Model): LayerValue => {
  switch (settings.dataSource) {
    case "DATA_LAYER": {
      return model.get("ecommerce.purchase.products");
    }
    case "STRING": {
      return parseProducts(givenText(settings.productData));
    }
    default: {
      return settings.productData;
    }
  }
};
const merchantOf = (settings: LayerRecord, model: Model): LayerRecord => {
  if (!isTrue(settings.enableMerchantFeedVariables)) {
    return {};
  }
  return settings.dataSource === "DATA_LAYER"
    ? {
        merchant_feed_label: model.get("merchant_feed_label"),
        merchant_feed_language: model.get("merchant_feed_language"),
        merchant_id: model.get("merchant_id"),
      }
    : {
        merchant_feed_label: settings.feedLabel,
        merchant_feed_language: settings.feedLanguage,
        merchant_id: settings.merchantId,
      };
};
const sendActivity: GoogleTag = (settings, { commands, model }) => {
  const advertiser = givenText(settings.advertiserId).replace(/^DC-/iu, "");
  const group = givenText(settings.groupTag);
  const activity = givenText(settings.activityTag);
  if (!advertiser || !group || !activity) {
    return false;
  }
  const method =
    methods.get(givenText(settings.countingMethod || settings.ordinalType)) ??
    "standard";
  const isImage = isTrue(settings.useImageTag);
  const shared = sharedFields(settings);
  const hasProducts = isTrue(settings.enableProductReporting);
  const fields: LayerRecord = {
    ...shared,
    ...advertising(settings, model),
    allow_custom_scripts: !isImage,
    items: hasProducts ? productsOf(settings, model) : [],
    match_id: settings.matchIdVariable,
    oref: isImage
      ? undefined
      : givenText(settings.url) || location.href.replace(/#.*$/su, ""),
    quantity: chosen(settings.quantity, shared.quantity),
    session_id: chosen(settings.sessionId, shared.session_id),
    tran: settings.transactionVariable,
    transaction_id: chosen(settings.orderId, shared.transaction_id),
    u: settings.userVariable,
    value: chosen(settings.revenue, shared.value),
    ...(hasProducts && merchantOf(settings, model)),
    ...(settings.userDataVariable && { user_data: settings.userDataVariable }),
    ...tableOf(settings.customVariable, "key", "value"),
  };
  commands.event(
    `DC-${advertiser}/${group}/${activity}+${method}`,
    "",
    googleParameters(fields)
  );
  return true;
};

const given = (fields: LayerRecord): LayerRecord =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) => value !== undefined && value !== ""
    )
  );
const linkConversions: GoogleTag = (settings, { commands, model }) => {
  const isCustom = isTrue(settings.enableCookieOverrides);
  const domains = givenText(settings.linkerDomains)
    .split(",")
    .map((domain) => domain.trim())
    .filter(Boolean);
  const isLinked = isTrue(settings.enableCrossDomain) && domains.length > 0;
  const fields: LayerRecord = {
    ads_data_redaction: model.get("ads_data_redaction"),
    url_passthrough: isTrue(settings.enableUrlPassthrough),
    ...(isCustom &&
      given({
        cookie_domain: settings.domain,
        cookie_flags: settings.cookieFlags,
        cookie_path: settings.path,
        cookie_prefix: settings.cookiePrefix,
      })),
    ...(isLinked && {
      linker: {
        accept_incoming: isTrue(settings.acceptIncoming),
        decorate_forms: isTrue(settings.formDecoration),
        domains,
        url_position: settings.urlPosition,
      },
    }),
  };
  commands.linkConversions(googleParameters(fields));
  return true;
};

/** Google's own tags by their type in an export. */
export const googleTags = new Map<string, GoogleTag>([
  ["awct", sendConversion],
  ["awud", sendUserData],
  ["flc", sendActivity],
  ["fls", sendActivity],
  ["gaawc", configure],
  ["gaawe", sendEvent],
  ["gclidw", linkConversions],
  ["googtag", configure],
  ["sp", sendRemarketing],
]);
