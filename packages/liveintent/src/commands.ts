import type {
  EmailExtraction,
  EventTriggeredCollection,
  LiveConnectSetup,
  PageDependentSettings,
  RegisterCommand,
} from "./types.js";

const extractionOf = (given: EmailExtraction = {}) => ({
  emailCssSelectors: given.emailCssSelectors ?? [],
  queryParameterRegexes: given.queryParameterRegexes ?? [],
  windowPropertyPaths: given.windowPropertyPaths ?? [],
});
export type ExtractionRules = ReturnType<typeof extractionOf>;
const triggersOf = (given: EventTriggeredCollection = {}) => ({
  onId5Change: { enabled: given.onId5Change?.enabled ?? false },
  pageEvents: given.pageEvents ?? [],
});
export type TriggerRules = ReturnType<typeof triggersOf>;

export const combineExtraction = (all: ExtractionRules[]): ExtractionRules => ({
  emailCssSelectors: all.flatMap((rules) => rules.emailCssSelectors),
  queryParameterRegexes: all.flatMap((rules) => rules.queryParameterRegexes),
  windowPropertyPaths: all.flatMap((rules) => rules.windowPropertyPaths),
});
export const combineTriggers = (all: TriggerRules[]): TriggerRules => ({
  onId5Change: { enabled: all.some((rules) => rules.onId5Change.enabled) },
  pageEvents: all.flatMap((rules) => rules.pageEvents),
});
const pageSettingsOf = (given: PageDependentSettings = {}) =>
  Object.fromEntries(
    Object.entries(given).map(([host, paths]) => [
      host,
      Object.fromEntries(
        Object.entries(paths).map(([path, rules]) => [
          path,
          {
            emailExtractionSettings: extractionOf(
              rules.emailExtractionSettings
            ),
            eventTriggeredCollectionSettings: triggersOf(
              rules.eventTriggeredCollectionSettings
            ),
          },
        ])
      ),
    ])
  );
const setupOf = (given: LiveConnectSetup | undefined): LiveConnectSetup =>
  given?.type === "first_party"
    ? {
        baseUrl: given.baseUrl.trim().replace(/\/+$/u, ""),
        type: "first_party",
      }
    : { type: "third_party" };

type Present<Settings> = {
  [Name in keyof Settings]?: Exclude<Settings[Name], undefined>;
};
/** Leave out missing settings, so that a default applies. */
const present = <
  Settings extends Partial<
    Record<keyof Settings, boolean | number | string | undefined>
  >,
>(
  settings: Settings | undefined
) =>
  // SAFETY: Only members without a value are removed.
  Object.fromEntries(
    Object.entries(settings ?? {}).filter(([, value]) => value !== undefined)
  ) as Present<Settings>;

/** Fill in LiveIntent's defaults. */
export const registrationOf = (command: RegisterCommand) => ({
  autoCollectSettings: {
    delay: 120,
    enabled: true,
    ...present(command.autoCollectSettings),
  },
  clientDetails: command.clientDetails,
  clientRef: command.clientRef,
  collectSettings: {
    retries: 3,
    timeout: 0,
    ...present(command.collectSettings),
  },
  consent: command.consent && {
    ...command.consent,
    forcedPrivacyMode: command.consent.forcedPrivacyMode ?? false,
  },
  emailExtractionSettings: extractionOf(command.emailExtractionSettings),
  eventTriggeredCollectionSettings: triggersOf(
    command.eventTriggeredCollectionSettings
  ),
  id5CollectionSettings: {
    enabled: false,
    pollingInterval: 500,
    ...present(command.id5CollectionSettings),
  },
  // LiveIntent accepts other ID cookie settings but does not use them.
  idCookieSettings: command.idCookieSettings ?? { type: "generated" as const },
  integration: command.integration,
  liveConnectSetup: setupOf(command.liveConnectSetup),
  pageDependentSettings: pageSettingsOf(command.pageDependentSettings),
  partnerCookies: new Set(command.partnerCookies),
  pixelSyncSettings: {
    enabled: false,
    euns: false,
    ...present(command.pixelSyncSettings),
  },
  resolveSettings: {
    identityPartner: "unknown",
    timeout: 5000,
    ...present(command.resolveSettings),
  },
  urlCollectionSettings: {
    mode: "full" as const,
    ...present(command.urlCollectionSettings),
  },
});
export type Registration = ReturnType<typeof registrationOf>;
