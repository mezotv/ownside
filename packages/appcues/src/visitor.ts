import { numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { parameter, withoutParameter } from "./addresses.js";
import {
  readSaved,
  readTab,
  readTabFields,
  saved,
  tab,
  writeSaved,
  writeTab,
  writeTabFields,
} from "./keys.js";
import type { Site } from "./settings.js";

const timezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

const testParameter = "appcuesTestContentId";
const testing = (previous: Fields): Fields => {
  const contentId = parameter(testParameter);
  if (contentId) {
    writeTab(tab.testing, "true");
    return { _testContentId: contentId, _testContentUrl: location.href };
  }
  if (!readTab(tab.testing)) {
    return { _testContentId: null, _testContentUrl: null };
  }
  const { _testContentId, _testContentUrl } = previous;
  return _testContentId && _testContentUrl
    ? { _testContentId, _testContentUrl }
    : {};
};

const describe = (site: Site, isNew: boolean, previous: Fields): Fields => {
  const address = location.href;
  const current = textOf(previous._currentPageUrl);
  const views = numberOf(previous._sessionPageviews) ?? 0;
  const random = Math.floor(Math.random() * 100);
  const followed =
    current === address ? textOf(previous._lastPageUrl) : current;
  return {
    _appId: site.bundle.defaultAppId || null,
    _currentPageTitle: document.title,
    _currentPageUrl: address,
    _hostname: location.hostname,
    _lastBrowserLanguage: navigator.languages?.[0] ?? navigator.language,
    _lastPageTitle: textOf(previous._currentPageTitle) ?? "",
    _lastPageUrl: (isNew ? document.referrer || current : followed) ?? "",
    _lastSeenAt: Date.now(),
    _sessionPageviews: current !== address || isNew ? views + 1 : views,
    _sessionRandomizer:
      (!isNew && numberOf(previous._sessionRandomizer)) || random,
    _timezoneCode: timezone(),
    _timezoneOffset: new Date().getTimezoneOffset(),
    _updatedAt: Date.now(),
    _userAgent: navigator.userAgent,
    ...testing(previous),
  };
};

/** Work out the automatic properties again and keep them for the next page. */
export const automaticProperties = (
  site: Site,
  isNew = false
): Fields | undefined => {
  if (site.flags.skipAutoProperties) {
    return;
  }
  const properties = describe(site, isNew, readTabFields(tab.user) ?? {});
  writeTabFields(tab.user, properties);
  if (parameter(testParameter)) {
    const address = withoutParameter(location.href, testParameter);
    history.replaceState(history.state, "", address);
    location.reload();
  }
  let localId = readSaved(saved.localId);
  if (!localId) {
    localId = crypto.randomUUID();
    writeSaved(saved.localId, localId);
  }
  const { _testContentUrl: _address, ...sent } = properties;
  return { _appcuesId: site.accountId, _localId: localId, ...sent };
};
