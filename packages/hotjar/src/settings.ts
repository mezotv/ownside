import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** One targeting rule from the site settings. */
export interface TargetingRule {
  component: string;
  match_operation: string;
  name?: string | undefined;
  negate?: boolean | undefined;
  pattern?: Value;
  rule_type?: string | undefined;
}

export type ListenMode = "automatic" | "automatic_with_fragments" | "manual";

/**
 * The settings that Hotjar serves for a site. The names match the JSON at the top
 * of static.hotjar.com/c/hotjar-<id>.js, so that JSON can be passed unchanged.
 */
export interface HotjarSettings {
  account_id?: number | null;
  account_signature?: string | null;
  anonymize_digits?: boolean;
  anonymize_emails?: boolean;
  continuous_capture_enabled?: boolean;
  features?: readonly string[];
  integrations?: Fields;
  legal_name?: string | null;
  polls?: readonly Fields[];
  privacy_policy_url?: string | null;
  rec_value?: number;
  record?: boolean;
  record_targeting_rules?: readonly TargetingRule[];
  recording_capture_keystrokes?: boolean;
  session_capture_console_consent?: boolean;
  site_id: number;
  state_change_listen_mode?: ListenMode;
  suppress_all?: boolean;
  suppress_all_on_specific_pages?: readonly TargetingRule[];
  suppress_text?: boolean;
  surveys?: readonly Fields[];
  tracking_code_verified?: boolean;
  user_attributes_enabled?: boolean;
}

const readRule = (value: Value): TargetingRule | undefined => {
  if (!isFields(value)) {
    return;
  }
  const component = textOf(value.component);
  const operation = textOf(value.match_operation);
  if (component === undefined || operation === undefined) {
    return;
  }
  return {
    component,
    match_operation: operation,
    name: textOf(value.name),
    negate: Boolean(value.negate),
    pattern: value.pattern,
    rule_type: textOf(value.rule_type),
  };
};
export const readRules = (value: Value) =>
  listOf(value)
    .map(readRule)
    .filter((rule) => rule !== undefined);

const listenMode = (value: Value): ListenMode =>
  value === "automatic" || value === "automatic_with_fragments"
    ? value
    : "manual";

/** Check settings from the network or the page and fill in what is missing. */
export const readSettings = (raw: Fields) => ({
  accountId: numberOf(raw.account_id) ?? null,
  accountSignature: textOf(raw.account_signature) ?? null,
  anonymizeDigits: Boolean(raw.anonymize_digits),
  anonymizeEmails: Boolean(raw.anonymize_emails),
  captureConsole: Boolean(raw.session_capture_console_consent),
  captureKeystrokes: Boolean(raw.recording_capture_keystrokes),
  continuousCapture: Boolean(raw.continuous_capture_enabled),
  features: new Set(
    listOf(raw.features)
      .map(textOf)
      .filter((name) => name !== undefined)
  ),
  integrations: fieldsOf(raw.integrations),
  legalName: textOf(raw.legal_name),
  listenMode: listenMode(raw.state_change_listen_mode),
  polls: listOf(raw.polls).filter(isFields),
  privacyPolicyUrl: textOf(raw.privacy_policy_url),
  record: Boolean(raw.record),
  recordRules: readRules(raw.record_targeting_rules),
  sampleRate: numberOf(raw.rec_value),
  siteId: numberOf(raw.site_id) ?? 0,
  suppressAll: Boolean(raw.suppress_all),
  suppressPages: readRules(raw.suppress_all_on_specific_pages),
  suppressText: Boolean(raw.suppress_text),
  surveys: listOf(raw.surveys).filter(isFields),
  userAttributes: Boolean(raw.user_attributes_enabled),
  verified: Boolean(raw.tracking_code_verified),
});
export type Site = ReturnType<typeof readSettings>;

/** Read typed settings through JSON, which also takes a private copy of them. */
export const copySettings = (settings: HotjarSettings) =>
  readSettings(parseFields(JSON.stringify(settings)) ?? {});

/** Find where the first JSON object in the text ends. */
const objectEnd = (text: string, start: number) => {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === "\\") {
        index += 1;
      } else if (character === '"') {
        quoted = false;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return start;
};

/**
 * Hotjar publishes the settings only inside its loader script. Read the JSON object
 * that the script assigns to hjSiteSettings. The script itself never runs.
 */
export const extractSettings = (script: string) => {
  const marker = /window\.hjSiteSettings\s*\|\|\s*(?=\{)/u.exec(script);
  if (!marker) {
    return;
  }
  const start = marker.index + marker[0].length;
  const raw = parseFields(script.slice(start, objectEnd(script, start)));
  return raw && numberOf(raw.site_id) ? raw : undefined;
};

export const settingsUrl = (siteId: number, version: number) =>
  `https://static.hotjar.com/c/hotjar-${siteId}.js?sv=${version}`;

/** Download the site settings as text. */
export const fetchSettings = async (
  siteId: number,
  version: number,
  signal: AbortSignal
) => {
  const response = await fetch(settingsUrl(siteId, version), {
    credentials: "omit",
    signal,
  });
  return response.ok ? extractSettings(await response.text()) : undefined;
};
