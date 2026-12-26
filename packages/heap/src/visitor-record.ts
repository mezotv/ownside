import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { cleanProperties, longestValue, shorten } from "./limits.js";
import type { Logger } from "./logger.js";

/** Select the named members that carry a value. */
export const pick = (record: Fields, names: readonly string[]): Fields =>
  Object.fromEntries(
    Object.entries(record).filter(
      ([key, value]) => names.includes(key) && value
    )
  );

/** Properties of the page view are not needed again, so they stay out of the cookie. */
export const fits = (record: Fields): Fields => {
  const session = fieldsOf(record.sessionProperties);
  if (!session.initial_pageview_info) {
    return record;
  }
  const {
    properties: _properties,
    source_properties: _source,
    ...pageview
  } = fieldsOf(session.initial_pageview_info);
  return {
    ...record,
    sessionProperties: { ...session, initial_pageview_info: pageview },
  };
};
const short = (value: Value) => shorten(String(value ?? ""), longestValue);
/** Limit the long texts of a session. */
export const shortened = (record: Fields, logger: Logger): Fields => {
  const fitted = fits(record);
  const session = fieldsOf(fitted.sessionProperties);
  const pageview = fieldsOf(session.initial_pageview_info);
  return {
    ...fitted,
    sessionProperties: {
      ...session,
      initial_pageview_info: {
        ...pageview,
        previous_page: short(pageview.previous_page),
        title: short(pageview.title),
        url: cleanProperties(fieldsOf(pageview.url), logger),
      },
      referrer: short(session.referrer),
      search_keyword: short(session.search_keyword),
      utm: cleanProperties(fieldsOf(session.utm), logger),
    },
  };
};
/** Keep only what identifies the session. */
export const reduced = (record: Fields): Fields => {
  const session = fieldsOf(record.sessionProperties);
  const { id, time } = fieldsOf(session.initial_pageview_info);
  return {
    ...record,
    sessionProperties: {
      id: session.id,
      initial_pageview_info: { id, time },
      time: session.time,
    },
  };
};
