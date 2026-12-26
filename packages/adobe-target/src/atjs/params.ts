import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";

import { isEmpty, isFilled, isHolder, isWord, present } from "./checks.js";
import type { Config } from "./settings.js";
import type { RequestDetails, TargetHost } from "./types.js";

const profilePrefix = "profile.";
/** Parameters that have a place of their own in a request. */
const special = new Set([
  "at_property",
  "categoryId",
  "mbox3rdPartyId",
  "orderId",
  "orderTotal",
  "productId",
  "productPurchasedId",
]);

const decode = (text: string) => {
  const trimmed = text.trim();
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
};
/** Join the names of nested records with dots. */
const flatten = (values: Fields, path = ""): Fields => {
  const result: Fields = {};
  for (const [name, value] of Object.entries(values)) {
    if (isHolder(value)) {
      // SAFETY: A list lists its members by number, as a record does by name.
      Object.assign(result, flatten(value as Fields, `${path}${name}.`));
    } else {
      result[path + name] = value;
    }
  }
  return result;
};
const fromQuery = (text: string): Fields => {
  const query = new URLSearchParams(text);
  const names = [...new Set(query.keys())].filter(isFilled);
  return Object.fromEntries(
    names.map((name) => {
      const values = query.getAll(name);
      return [name, values.length > 1 ? values : (values[0] ?? "")];
    })
  );
};
const fromPairs = (pairs: string[]): Fields => {
  const result: Fields = {};
  for (const pair of pairs.filter(isFilled)) {
    const index = pair.indexOf("=");
    if (isFilled(pair.slice(0, Math.max(index, 0)))) {
      result[decode(pair.slice(0, index))] = decode(pair.slice(index + 1));
    }
  }
  return result;
};
/** Pages describe themselves with a function that returns one of three shapes. */
const readPage = (describe: TargetHost["targetPageParams"]): Fields => {
  if (!isCallable(describe)) {
    return {};
  }
  try {
    const found = describe();
    if (Array.isArray(found)) {
      return fromPairs(found);
    }
    if (isWord(found)) {
      return fromQuery(found);
    }
    return isHolder(found) ? flatten(found) : {};
  } catch {
    // The page's own code failed. The request leaves without its parameters.
    return {};
  }
};

export const pageParams = (
  host: TargetHost,
  { globalMboxName, globalMboxParams, mboxParams }: Config,
  mbox: string | undefined
): Fields => ({
  ...mboxParams,
  ...readPage(host.targetPageParamsAll),
  ...(mbox === globalMboxName && {
    ...globalMboxParams,
    ...readPage(host.targetPageParams),
  }),
});

const written = (value: Value) => (present(value) ? value : "");
const ownParams = (params: Fields): Fields =>
  Object.fromEntries(
    Object.entries(params)
      .filter(([name]) => !name.includes(profilePrefix) && !special.has(name))
      .map(([name, value]) => [name, written(value)])
  );
const profileParams = (params: Fields): Fields =>
  Object.fromEntries(
    Object.entries(params)
      .filter(([name]) => name.includes(profilePrefix))
      .map(([name, value]) => [
        name.slice(profilePrefix.length),
        written(value),
      ])
  );
const profileValues = (values: Fields): Fields =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, written(value)])
  );
const orderIn = (params: Fields): Fields => {
  const { orderId, orderTotal, productPurchasedId } = params;
  const total = Number(orderTotal ?? Number.NaN);
  const products = (isWord(productPurchasedId) ? productPurchasedId : "")
    .split(",")
    .map((id) => id.trim())
    .filter(isFilled);
  return {
    ...(present(orderId) && { id: orderId }),
    ...(!Number.isNaN(total) && { total }),
    ...(products.length > 0 && { purchasedProductIds: products }),
  };
};
const productIn = ({ categoryId, productId }: Fields): Fields => ({
  ...(present(productId) && { id: productId }),
  ...(present(categoryId) && { categoryId }),
});

/** Sort parameters into the groups of a delivery request, without empty groups. */
export const detailsOf = (
  params: Fields,
  item: RequestDetails = {}
): RequestDetails => {
  const groups = {
    order: { ...orderIn(params), ...item.order },
    parameters: { ...ownParams(params), ...ownParams(item.parameters ?? {}) },
    product: { ...productIn(params), ...item.product },
    profileParameters: Object.fromEntries(
      Object.entries({
        ...profileParams(params),
        ...profileValues(item.profileParameters ?? {}),
      }).filter(([name]) => isFilled(name))
    ),
  };
  return Object.fromEntries(
    Object.entries(groups).filter(([, group]) => !isEmpty(group))
  );
};
