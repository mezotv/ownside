import type { Fields } from "@ownside/core/values";
import { listOf } from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import type { HubSettings } from "./settings.js";

/** Some IDs come as an address, such as "gid://shopify/Product/1". */
const shortId = (id: string) => id.split("/").at(-1) ?? "";

/** Leave out the products that the merchant does not want to show. */
export const withoutExcluded = <Item extends Fields>(
  { data }: HubSettings,
  products: Item[]
) => {
  if (data.productExclusionsEnabled !== true) {
    return products;
  }
  const excluded = new Set(
    listOf(data.excludedProductExternalIds).map((id) => shortId(idOf(id)))
  );
  return products.filter(({ id }) => !excluded.has(shortId(idOf(id))));
};
