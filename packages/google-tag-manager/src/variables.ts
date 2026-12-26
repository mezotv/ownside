import { isCallable } from "@ownside/core/callable";
import { cookieEntries } from "@ownside/core/cookies";

import { isOutbound, readAddress } from "./addresses.js";
import type { AddressSettings } from "./addresses.js";
import { matchesPattern } from "./conditions.js";
import { constantOf } from "./container.js";
import type {
  ContainerVersion,
  ExportedVariable,
  Parameter,
} from "./container.js";
import {
  elementText,
  findElement,
  readAttribute,
  tagNameOf,
  visiblePercent,
} from "./elements.js";
import type { ContainerCommands } from "./google-tags.js";
import type { Model, Moment } from "./model.js";
import { rawText, resolveParameter, resolveSettings } from "./parameters.js";
import type { ReadVariable } from "./parameters.js";
import {
  givenText,
  isElement,
  isString,
  isTrue,
  listOf,
  memberOf,
  ownOf,
  recordOf,
  textOf,
} from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";

/** Answers a variable that exists only as code in the container. */
export type VariableHook = (read: ReadVariable) => LayerValue;

export interface VariableContext {
  /** The Google client, which also finds contact details on the page. */
  commands: () => ContainerCommands | undefined;
  hooks: Record<string, VariableHook | undefined>;
  isAllowed: (type: string) => boolean;
  model: Model;
  publicId: string;
  version: ContainerVersion;
}
interface ReaderContext extends VariableContext {
  /** The event for which the variable is read. */
  moment: Moment;
}
type Reader = (settings: LayerRecord, context: ReaderContext) => LayerValue;

const withDefault = (value: LayerValue, settings: LayerRecord) =>
  value === undefined && isTrue(settings.setDefaultValue)
    ? settings.defaultValue
    : value;

const pageAddress = ({ model }: VariableContext) =>
  givenText(model.getFlat("gtm.url")) || location.href;
const namesOf = (value: LayerValue) =>
  Array.isArray(value)
    ? listOf(value).map((item) => givenText(item))
    : givenText(value)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
const addressSettings = (settings: LayerRecord): AddressSettings => {
  const { component, defaultPages, queryKey, stripWww } = settings;
  // Exports also have "enable" flags for these two, which only show the settings.
  const keys = settings.multiQueryKeys
    ? namesOf(queryKey)
    : [givenText(queryKey)];
  const given = keys.filter(Boolean);
  return {
    component: givenText(component) || "URL",
    defaultPages: namesOf(defaultPages),
    stripWww: isTrue(stripWww),
    ...(given.length > 0 && {
      query: {
        ignoreEmpty: isTrue(settings.ignoreEmptyQueryParam),
        keys: given,
      },
    }),
  };
};

const eventFields = new Map([
  ["CLASSES", "gtm.elementClasses"],
  ["ELEMENT", "gtm.element"],
  ["HISTORY_CHANGE_SOURCE", "gtm.historyChangeSource"],
  ["HISTORY_NEW_STATE", "gtm.newHistoryState"],
  ["HISTORY_NEW_URL_FRAGMENT", "gtm.newUrlFragment"],
  ["HISTORY_OLD_STATE", "gtm.oldHistoryState"],
  ["HISTORY_OLD_URL_FRAGMENT", "gtm.oldUrlFragment"],
  ["ID", "gtm.elementId"],
  ["TARGET", "gtm.elementTarget"],
]);
const readEventAddress = (settings: LayerRecord, { moment }: ReaderContext) => {
  const address =
    givenText(moment.get("gtm.elementUrl")) || givenText(settings.defaultValue);
  const given = addressSettings(settings);
  if (given.component === "IS_OUTBOUND") {
    return isOutbound(address, settings.affiliatedDomains);
  }
  if (given.component === "URL") {
    return address;
  }
  return address === "" ? "" : readAddress(address, given);
};
const readEventElement: Reader = (settings, context) => {
  const { attribute, defaultValue: fallback, varType } = settings;
  const { moment } = context;
  const element = moment.get("gtm.element");
  switch (varType) {
    case "TAG_NAME": {
      return (isElement(element) && tagNameOf(element)) || fallback;
    }
    case "TEXT": {
      return (isElement(element) && elementText(element)) || fallback;
    }
    case "URL": {
      return readEventAddress(settings, context);
    }
    case "ATTRIBUTE": {
      const value =
        isElement(element) && readAttribute(element, givenText(attribute));
      return value || fallback || "";
    }
    default: {
      return moment.get(eventFields.get(givenText(varType)) ?? "") ?? fallback;
    }
  }
};

const readCookies: Reader = ({ decodeCookie, name }, { model }) => {
  const given = model.getFlat("gtm.cookie");
  const entries = cookieEntries(
    isString(given) ? { cookie: given } : undefined
  );
  const value = entries.find(([key]) => key === name)?.[1];
  if (value === undefined || !isTrue(decodeCookie)) {
    return value;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    // A cookie that is not encoded properly counts as missing.
  }
};

/** The answer is always text, even "null" for an element or attribute that is missing. */
const readPageElement: Reader = (settings) => {
  const element = findElement(settings);
  const name = givenText(settings.attributeName);
  if (!element) {
    return textOf(null);
  }
  return name
    ? textOf(readAttribute(element, name)).trim()
    : elementText(element);
};

const readGlobal: Reader = (settings) => {
  const page: Window = window;
  // SAFETY: Containers name globals of the page. The value is only passed on.
  let value: LayerValue = page as LayerRecord & Window;
  for (const key of givenText(settings.name).split(".")) {
    if (value === null || value === undefined) {
      return withDefault(undefined, settings);
    }
    value = memberOf(value, key);
  }
  return withDefault(value, settings);
};

const rowsOf = (settings: LayerRecord) =>
  listOf(settings.map).map((row) => recordOf(row));
const readLookup: Reader = (settings) => {
  const input = textOf(settings.input);
  const row = rowsOf(settings).find(({ key }) => textOf(key) === input);
  return withDefault(row?.value, settings);
};
const readPatterns: Reader = (settings) => {
  const { fullMatch, ignoreCase, replaceAfterMatch } = settings;
  const input = textOf(settings.input);
  const loose = isTrue(ignoreCase);
  for (const { key, value } of rowsOf(settings)) {
    const source = givenText(key);
    const pattern = isTrue(fullMatch) ? `^(?:${source})$` : source;
    if (matchesPattern(input, pattern, loose)) {
      if (!isTrue(replaceAfterMatch)) {
        return value;
      }
      // The same syntax as in the test for a match.
      const expression = new RegExp(pattern, loose ? "i" : "");
      return input.replace(expression, givenText(value));
    }
  }
  return withDefault(undefined, settings);
};

const readRandom: Reader = ({ max, min }) => {
  const lowest = Number(min ?? 0);
  const highest = Number(max ?? 2_147_483_647);
  return Math.round(Math.random() * (highest - lowest) + lowest);
};

const readVisibility: Reader = (settings) => {
  const percent = visiblePercent(findElement(settings));
  return settings.outputMethod === "PERCENT"
    ? percent
    : percent > 0 && percent >= Number(settings.onScreenRatio ?? 0);
};

const contactNames = ["email", "phone_number"];
const encodedNames = ["sha256_email_address", "sha256_phone_number"];
const addressNames = [
  "first_name",
  "last_name",
  "street",
  "sha256_first_name",
  "sha256_last_name",
  "sha256_street",
  "city",
  "region",
  "country",
  "postal_code",
];
const pick = (source: LayerRecord, names: readonly string[]) =>
  Object.fromEntries(
    names.flatMap((name) =>
      source[name] === undefined ? [] : [[name, source[name]] as const]
    )
  );
const originOf = (value: LayerValue, mode: "c" | "m"): LayerValue =>
  Array.isArray(value) ? value.map(() => ({ mode })) : { mode };
/** Pick contact data and note where each value comes from. */
const describe = (
  source: LayerRecord,
  names: readonly string[],
  mode: "c" | "m"
): LayerRecord => {
  const picked = pick(source, names);
  return {
    ...picked,
    _tag_metadata: Object.fromEntries(
      Object.entries(picked).map(([name, value]) => [
        name,
        originOf(value, mode),
      ])
    ),
  };
};
const readAutomaticContacts: Reader = (settings, { commands }) => {
  const hasChoices = isTrue(settings.isAutoCollectPiiEnabledFlag);
  const exclude = isTrue(settings.enableElementBlocking)
    ? listOf(settings.disabledElements).map((row) =>
        givenText(recordOf(row).column1)
      )
    : [];
  return commands()?.findContacts({
    address: hasChoices && isTrue(settings.autoAddressEnabled),
    email: !hasChoices || textOf(settings.autoEmailEnabled) !== "false",
    exclude: exclude.filter(Boolean),
    phone: hasChoices && isTrue(settings.autoPhoneEnabled),
  });
};
/** Contact data that the author of the container has mapped, or that the page shows. */
const readContacts: Reader = (settings, context) => {
  if (settings.mode === "AUTO") {
    return readAutomaticContacts(settings, context);
  }
  const isCode = settings.mode === "CODE";
  const mode = isCode ? "c" : "m";
  const source = isCode ? recordOf(settings.dataSource) : settings;
  const given = isCode ? source.address : settings;
  const address = (Array.isArray(given) ? listOf(given) : [given])
    .map((entry) => recordOf(entry))
    .filter((entry) => Object.keys(pick(entry, addressNames)).length > 0)
    .map((entry) => describe(entry, addressNames, mode));
  return {
    ...describe(
      source,
      isCode ? [...contactNames, ...encodedNames] : contactNames,
      mode
    ),
    ...(address.length > 0 && { address }),
    _tag_mode: isCode ? "CODE" : "MANUAL",
  };
};

const readers = new Map<string, Reader>([
  ["aev", readEventElement],
  ["awec", readContacts],
  ["c", ({ value }) => value],
  ["cid", (_settings, { publicId }) => publicId],
  ["ctv", (_settings, { version }) => version.containerVersionId ?? "1"],
  ["d", readPageElement],
  ["dbg", () => false],
  ["e", (_settings, { moment }) => moment.get("event")],
  [
    "f",
    (settings, { model }) => {
      const address =
        givenText(model.getFlat("gtm.referrer")) || document.referrer;
      return address ? readAddress(address, addressSettings(settings)) : "";
    },
  ],
  ["gtcs", (settings) => settings],
  ["gtes", (settings) => settings],
  ["j", readGlobal],
  ["k", readCookies],
  ["r", readRandom],
  ["remm", readPatterns],
  ["smm", readLookup],
  [
    "u",
    (settings, context) =>
      readAddress(
        givenText(settings.customUrlSource) || pageAddress(context),
        addressSettings(settings)
      ),
  ],
  [
    "v",
    (settings, { model }) => {
      const name = givenText(settings.name);
      const second = Number(settings.dataLayerVersion ?? 2) !== 1;
      return withDefault(
        second ? model.get(name) : model.getFlat(name),
        settings
      );
    },
  ],
  ["vis", readVisibility],
]);

/** Built-in variables that read one key of the data layer. */
const layerKeys = new Map([
  ["CLICK_CLASSES", "elementClasses"],
  ["CLICK_ELEMENT", "element"],
  ["CLICK_ID", "elementId"],
  ["CLICK_TARGET", "elementTarget"],
  ["CLICK_URL", "elementUrl"],
  ["ELEMENT_VISIBILITY_FIRST_TIME", "visibleFirstTime"],
  ["ELEMENT_VISIBILITY_RATIO", "visibleRatio"],
  ["ELEMENT_VISIBILITY_RECENT_TIME", "visibleLastTime"],
  ["ELEMENT_VISIBILITY_TIME", "visibleTime"],
  ["ERROR_LINE", "errorLineNumber"],
  ["ERROR_MESSAGE", "errorMessage"],
  ["ERROR_URL", "errorUrl"],
  ["FORM_CLASSES", "elementClasses"],
  ["FORM_ELEMENT", "element"],
  ["FORM_ID", "elementId"],
  ["FORM_TARGET", "elementTarget"],
  ["FORM_URL", "elementUrl"],
  ["HISTORY_SOURCE", "historyChangeSource"],
  ["NEW_HISTORY_FRAGMENT", "newUrlFragment"],
  ["NEW_HISTORY_STATE", "newHistoryState"],
  ["NEW_HISTORY_URL", "newUrl"],
  ["OLD_HISTORY_FRAGMENT", "oldUrlFragment"],
  ["OLD_HISTORY_STATE", "oldHistoryState"],
  ["OLD_HISTORY_URL", "oldUrl"],
  ["SCROLL_DEPTH_DIRECTION", "scrollDirection"],
  ["SCROLL_DEPTH_THRESHOLD", "scrollThreshold"],
  ["SCROLL_DEPTH_UNITS", "scrollUnits"],
  ["VIDEO_CURRENT_TIME", "videoCurrentTime"],
  ["VIDEO_DURATION", "videoDuration"],
  ["VIDEO_PERCENT", "videoPercent"],
  ["VIDEO_PROVIDER", "videoProvider"],
  ["VIDEO_STATUS", "videoStatus"],
  ["VIDEO_TITLE", "videoTitle"],
  ["VIDEO_URL", "videoUrl"],
  ["VIDEO_VISIBLE", "videoVisible"],
]);
interface Definition extends ExportedVariable {
  fixed?: LayerRecord;
}
const builtIns = new Map<string, Definition>([
  ...[...layerKeys].map(
    ([type, key]) =>
      [
        type,
        { fixed: { dataLayerVersion: 1, name: `gtm.${key}` }, type: "v" },
      ] as const
  ),
  ["CLICK_TEXT", { fixed: { varType: "TEXT" }, type: "aev" }],
  ["CONTAINER_ID", { type: "cid" }],
  ["CONTAINER_VERSION", { type: "ctv" }],
  ["DEBUG_MODE", { type: "dbg" }],
  ["EVENT", { type: "e" }],
  ["FORM_TEXT", { fixed: { varType: "TEXT" }, type: "aev" }],
  ["HTML_ID", { type: "html-id" }],
  ["PAGE_HOSTNAME", { fixed: { component: "HOST" }, type: "u" }],
  ["PAGE_PATH", { fixed: { component: "PATH" }, type: "u" }],
  ["PAGE_URL", { fixed: { component: "URL" }, type: "u" }],
  ["RANDOM_NUMBER", { type: "r" }],
  ["REFERRER", { fixed: { component: "URL" }, type: "f" }],
]);

const changeCase = (value: LayerValue, conversion: string) => {
  if (!isString(value) || conversion === "") {
    return value;
  }
  return conversion === "LOWERCASE" ? value.toLowerCase() : value.toUpperCase();
};
type Separator = "" | "," | ".";
/** A single separator with three digits behind it groups thousands. */
const separatorOf = (text: string): Separator => {
  const commas = text.split(",").length - 1;
  const periods = text.split(".").length - 1;
  if (commas > 0 && periods > 0) {
    if (text.lastIndexOf(".") > text.lastIndexOf(",")) {
      return periods === 1 ? "." : "";
    }
    return commas === 1 ? "," : "";
  }
  if (commas + periods !== 1) {
    return "";
  }
  const separator = commas === 1 ? "," : ".";
  const digits = text.split(separator)[1]?.replaceAll(/\D/gu, "") ?? "";
  return digits.length === 3 ? "" : separator;
};
const separators = new Map<string, Separator>([
  ["COMMA", ","],
  ["PERIOD", "."],
]);
/** A value that holds no number stays as it is. */
const toNumber = (value: LayerValue, conversion: string) => {
  if (Number.isFinite(value) || conversion === "") {
    return value;
  }
  const text = textOf(value);
  const separator = separators.get(conversion) ?? separatorOf(text);
  const digits = [...text]
    .filter((letter) => /[0-9+-]/u.test(letter) || letter === separator)
    .join("")
    .replaceAll(",", ".");
  const number = Number(digits);
  return digits === "" || Number.isNaN(number) ? value : number;
};
const toBoolean = (value: LayerValue) =>
  textOf(value).toLowerCase() !== "false" && Boolean(value);

/** Conversions run in turn, so a converted value can be converted again. */
const formatVariable = (
  given: LayerValue,
  format: NonNullable<ExportedVariable["formatValue"]>,
  read: ReadVariable
) => {
  const replace = (
    value: LayerValue,
    from: LayerValue,
    to: Parameter | undefined
  ) => (to && value === from ? resolveParameter(to, read) : value);
  let value = changeCase(given, constantOf(format.caseConversionType));
  value = toNumber(value, constantOf(format.convertToNumber));
  value = replace(value, null, format.convertNullToValue);
  value = replace(value, undefined, format.convertUndefinedToValue);
  value = format.convertToBoolean ? toBoolean(value) : value;
  value = replace(value, true, format.convertTrueToValue);
  return replace(value, false, format.convertFalseToValue);
};

/** Whether a variable has no value until the options bring its code. */
export const lacksReader = (
  { parameter, type = "" }: ExportedVariable,
  hasGoogle: boolean
) =>
  !readers.has(type) ||
  (type === "awec" && !hasGoogle && rawText(parameter, "mode") === "AUTO");

/** Read the variables of a container by name, for one event at a time. */
export const createVariables = (context: VariableContext) => {
  const { hooks, isAllowed, version } = context;
  const definitions = new Map<string, Definition>([["_event", { type: "e" }]]);
  for (const { name, type } of version.builtInVariable ?? []) {
    const definition = builtIns.get(constantOf(type));
    if (definition) {
      definitions.set(name ?? "", definition);
    }
  }
  for (const definition of version.variable ?? []) {
    definitions.set(definition.name ?? "", definition);
  }
  const reading = new Set<string>();
  const evaluate = (
    name: string,
    definition: Definition,
    { moment, read }: { moment: Moment; read: ReadVariable }
  ): LayerValue => {
    const { fixed, formatValue, parameter, type = "" } = definition;
    const hook = ownOf(hooks, name);
    const reader = readers.get(type);
    let value: LayerValue;
    if (isCallable(hook)) {
      value = hook(read);
    } else if (reader) {
      value = reader(fixed ?? resolveSettings(parameter, read), {
        ...context,
        moment,
      });
    }
    return formatValue ? formatVariable(value, formatValue, read) : value;
  };
  return (moment: Moment): ReadVariable => {
    const read: ReadVariable = (name) => {
      const definition = definitions.get(name);
      if (
        !definition ||
        reading.has(name) ||
        !isAllowed(definition.type ?? "")
      ) {
        return;
      }
      reading.add(name);
      try {
        return evaluate(name, definition, { moment, read });
      } catch {
        // Tag Manager gives false for a variable that fails.
        return false;
      } finally {
        reading.delete(name);
      }
    };
    return read;
  };
};
