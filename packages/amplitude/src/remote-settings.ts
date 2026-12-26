import { fieldsOf, isFields, isFlag, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { projectPattern } from "./environment.js";
import type { Logger } from "./logger.js";
import { safeHeaders } from "./network-values.js";
import type { Autocapture, AutocaptureOptions } from "./options.js";
import type { Settings } from "./settings.js";

type Setting = Fields | RegExp | string;

/** `{ enabled: false }` means false, and `{ enabled: true }` means true or its other members. */
const simplify = (value: Value): Value => {
  if (!isFields(value)) {
    return value;
  }
  const { enabled, ...rest } = value;
  if (enabled === false) {
    return false;
  }
  const members = isFlag(enabled) ? rest : value;
  if (enabled === true && Object.keys(rest).length === 0) {
    return true;
  }
  return Object.fromEntries(
    Object.entries(members).map(([key, item]) => [key, simplify(item)])
  );
};

const rename = (settings: Fields, from: string, to: string): Fields => {
  const { [from]: value, ...rest } = settings;
  return value ? { ...rest, [to]: value } : settings;
};
const readPatterns = (sources: Value, logger: Logger) =>
  listOf(sources).flatMap((source) => {
    try {
      return [projectPattern(String(source))];
    } catch {
      logger.warn(`Invalid regex pattern: ${source}`);
      return [];
    }
  });

const readHeaders = (choice: Value): Value => {
  if (!isFields(choice)) {
    return choice;
  }
  const { allowlist, captureSafeHeaders } = choice;
  if (!captureSafeHeaders && !allowlist) {
    return choice;
  }
  return allowlist === undefined || Array.isArray(allowlist)
    ? [...(captureSafeHeaders ? safeHeaders : []), ...listOf(allowlist)]
    : undefined;
};
const readRule = (value: Value, logger: Logger) => {
  const { urlsRegex, ...rule } = fieldsOf(value);
  const urls: Setting[] = [
    ...listOf(rule.urls).map(String),
    ...readPatterns(urlsRegex, logger),
  ];
  return {
    ...rule,
    requestHeaders: readHeaders(rule.requestHeaders),
    responseHeaders: readHeaders(rule.responseHeaders),
    urls,
  };
};
const readElements = (settings: Fields, logger: Logger) => {
  const {
    exposureDuration,
    pageUrlAllowlistRegex,
    viewportContentUpdated: viewport,
    ...rest
  } = settings;
  const content = {
    ...(exposureDuration !== undefined && { exposureDuration }),
    ...(viewport === false ? { enabled: false } : fieldsOf(viewport)),
  };
  const patterns = readPatterns(pageUrlAllowlistRegex, logger);
  return {
    ...rest,
    ...((viewport !== undefined || exposureDuration !== undefined) && {
      viewportContentUpdated: content,
    }),
    ...(patterns.length > 0 && {
      pageUrlAllowlist: [
        ...listOf(settings.pageUrlAllowlist).map(String),
        ...patterns,
      ],
    }),
  };
};

/** Translate the names of Amplitude's settings service into options. */
const readAutocapture = (settings: Fields, logger: Logger) => {
  const { elementInteractions, frustrationInteractions, networkTracking } =
    settings;
  const translated = {
    ...settings,
    ...(isFields(frustrationInteractions) && {
      frustrationInteractions: rename(
        rename(frustrationInteractions, "rageClick", "rageClicks"),
        "deadClick",
        "deadClicks"
      ),
    }),
    ...(isFields(elementInteractions) && {
      elementInteractions: readElements(elementInteractions, logger),
    }),
    ...(isFields(networkTracking) &&
      Array.isArray(networkTracking.captureRules) && {
        networkTracking: {
          ...networkTracking,
          captureRules: networkTracking.captureRules.map((rule) =>
            readRule(rule, logger)
          ),
        },
      }),
  };
  // SAFETY: Amplitude validates these settings before it publishes them, and each plugin checks its own part.
  return translated as AutocaptureOptions;
};
const expand = (choice: Autocapture | undefined): AutocaptureOptions =>
  choice === true || choice === false
    ? {
        attribution: choice,
        elementInteractions: choice,
        fileDownloads: choice,
        formInteractions: choice,
        frustrationInteractions: choice,
        pageViews: choice,
        sessions: choice,
        webVitals: choice,
      }
    : { ...choice };

/** Apply the settings that the project has in Amplitude. They win over the page's options. */
export const applyRemoteSettings = (config: Fields, settings: Settings) => {
  const { autocapture } = fieldsOf(simplify(config));
  if (isFlag(autocapture)) {
    settings.autocapture = autocapture;
  } else if (isFields(autocapture)) {
    settings.autocapture = {
      ...expand(settings.autocapture),
      ...readAutocapture(autocapture, settings.loggerProvider),
    };
  }
  if (autocapture !== undefined) {
    settings.defaultTracking = settings.autocapture;
  }
};
