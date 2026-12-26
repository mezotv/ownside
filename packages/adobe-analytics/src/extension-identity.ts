import { criterionOf, matches } from "./core-match.js";
import {
  isItems,
  isWord,
  itemList,
  itemsOf,
  numberIn,
  wordOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { AdobeLibrary } from "./library.js";
import type { BuiltIn } from "./satellite-types.js";
import type { ExtensionFactory } from "./satellite.js";
import type { CustomerInput, VisitorConfig } from "./visitor-types.js";

const day = 86_400;
const units = new Map<Item, number>([
  ["Days", day],
  ["Hours", 3600],
  ["Months", 30 * day],
  ["Weeks", 7 * day],
  ["Years", 365 * day],
]);
const defaultLifetime = 13 * 30 * day;

/** Translate the settings of the extension into options of the ID service. */
const configOf = (settings: Items): VisitorConfig => {
  const config: Items = {};
  for (const item of itemList(settings.variables)) {
    const { name, value } = itemsOf(item);
    const text = String(value).toLowerCase();
    config[String(name)] = ["false", "true"].includes(text)
      ? text === "true"
      : value;
  }
  const { doesOptInApply, isOptInStorageEnabled, optInStorageExpiry } =
    settings;
  if (doesOptInApply === true) {
    config.doesOptInApply = true;
  } else if (doesOptInApply && settings.optInCallback) {
    config.doesOptInApply = settings.optInCallback;
  }
  const unit = units.get(settings.timeUnit);
  if (optInStorageExpiry && unit) {
    config.optInStorageExpiry = numberIn(optInStorageExpiry) * unit;
  } else if (!optInStorageExpiry && isOptInStorageEnabled === true) {
    config.optInStorageExpiry = defaultLifetime;
  }
  const approvals =
    settings.preOptInApprovals || settings.preOptInApprovalInput;
  for (const [name, value] of Object.entries({
    isIabContext: settings.isIabContext,
    isOptInStorageEnabled,
    optInCookieDomain: settings.optInCookieDomain,
    preOptInApprovals: approvals,
    previousPermissions: settings.previousPermissions,
  })) {
    if (value) {
      config[name] = value;
    }
  }
  // SAFETY: The extension stores options under the names of the ID service.
  return config as VisitorConfig;
};

/** The Experience Cloud ID Service extension. */
export const createIdentityExtension =
  (library: AdobeLibrary): ExtensionFactory =>
  ({ page, satellite, turbineFor }) => {
    const turbine = turbineFor("adobe-mcid");
    const { logger } = turbine;
    const settings = turbine.getExtensionSettings();
    library.exposeVisitor();
    const excluded = itemList(settings.pathExclusions).some((exclusion) =>
      matches(page.host.location.pathname, criterionOf(exclusion))
    );
    const create = () => {
      if (excluded) {
        logger.warn(
          "MCID library not loaded. One of the path exclusions matches the current path."
        );
        return null;
      }
      if (!isWord(settings.orgId)) {
        throw new TypeError("Org ID is not a string.");
      }
      const visitor = library.visitorOf(settings.orgId, configOf(settings));
      visitor.getMarketingCloudVisitorID((id) => {
        logger.info(`Obtained Marketing Cloud Visitor Id: ${id}`);
      }, true);
      return visitor;
    };
    const visitor = create();
    satellite.getVisitorId = () => visitor;

    let ecid: string | undefined;
    const modules = new Map<string, () => BuiltIn>([
      [
        "ecid",
        () => {
          visitor?.onReceiveEcid((id) => {
            ecid = id;
          });
          return { displayName: "ECID", name: "ecid", run: () => ecid };
        },
      ],
      [
        "setCustomerIds",
        () => ({
          displayName: "Set Customer IDs",
          name: "set-customer-ids",
          run: ({ customerIds }) => {
            if (!visitor) {
              logger.warn(
                "MCID instance cannot be found. Cannot set Customer IDs."
              );
              return;
            }
            const accepted: Items = {};
            const rejected: Item[] = [];
            for (const item of itemList(customerIds)) {
              const { authState, hashType, integrationCode, value } =
                itemsOf(item);
              const code = wordOf(integrationCode);
              if (code && isWord(value) && value && isItems(item)) {
                accepted[code] = {
                  id: value,
                  ...("authState" in item && { authState }),
                  ...("hashType" in item && { hashType }),
                };
              } else {
                rejected.push(item);
              }
            }
            if (rejected.length) {
              logger.warn(
                `Rejected these customer ids: ${JSON.stringify(rejected)}`
              );
            }
            // SAFETY: The loop above only adds complete identifiers.
            visitor.setCustomerIDs(accepted as CustomerInput);
          },
        }),
      ],
    ]);
    return {
      displayName: "Experience Cloud ID Service",
      shared: { "mcid-instance": visitor },
      use: (path) => modules.get(path.replaceAll(/^.*\/|\.js$/gu, ""))?.(),
    };
  };
