import type { Fields } from "@ownside/core/values";

/** Klaviyo's page names for profile fields, and their API names. */
const profileNames = new Map([
  ["$anonymous", "anonymous_id"],
  ["$email", "email"],
  ["$first_name", "first_name"],
  ["$id", "external_id"],
  ["$image", "image"],
  ["$kid", "id"],
  ["$last_name", "last_name"],
  ["$locale", "locale"],
  ["$organization", "organization"],
  ["$phone_number", "phone_number"],
  ["$title", "title"],
  ["_kx", "_kx"],
  ["email", "email"],
  ["phone_number", "phone_number"],
]);
const locationNames = new Map([
  ["$address1", "address1"],
  ["$address2", "address2"],
  ["$city", "city"],
  ["$country", "country"],
  ["$region", "region"],
  ["$timezone", "timezone"],
  ["$zip", "zip"],
]);

/** Arrange page fields as the API expects them. Unknown fields become properties. */
export const formatProfile = (fields: Fields, token?: string) => {
  const known: Fields = {};
  const place: Fields = {};
  const properties: Fields = {};
  for (const [key, value] of Object.entries(fields)) {
    const name = profileNames.get(key);
    const part = locationNames.get(key);
    if (name) {
      known[name] = value;
    } else if (part) {
      place[part] = value;
    } else {
      properties[key] = value;
    }
  }
  const kx = token || known._kx;
  delete known._kx;
  return {
    ...known,
    ...(Object.keys(place).length > 0 && { location: place }),
    properties,
    ...(kx && { _kx: kx }),
  };
};

const legacyNames = new Map(
  [...profileNames].map(([name, field]) => [field, name])
);
/** Store API names under the names that the cookie uses. */
export const renameForCookie = (fields: Fields): Fields => {
  const renamed = { ...fields };
  for (const [field, name] of legacyNames) {
    if (field in renamed) {
      renamed[name] = renamed[field];
      Reflect.deleteProperty(renamed, field);
    }
  }
  return renamed;
};
