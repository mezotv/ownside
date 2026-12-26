import { isPresent } from "@ownside/core/values";

/** Where the visitor is, as far as the server could tell. */
export interface Place {
  continent: string | undefined;
  country: string | undefined;
}

const union = new Set(
  "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK".split(
    " "
  )
);
/** Every code that names the place. Klaviyo gives continents a prefix. */
export const placeCodes = ({ continent, country }: Place) =>
  [
    country,
    continent && `con_${continent}`,
    country && union.has(country) ? "con_EUP" : undefined,
  ].filter(isPresent);
