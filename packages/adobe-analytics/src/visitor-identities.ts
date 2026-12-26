import { sha256Hex } from "@ownside/core/digests";
import { isPresent } from "@ownside/core/values";

import { isString } from "./tracker-text.js";
import { hashText } from "./visitor-store.js";
import type { VisitorStore } from "./visitor-store.js";
import { AuthState } from "./visitor-types.js";
import type {
  AllCustomerIds,
  CustomerId,
  CustomerIds,
  CustomerInput,
} from "./visitor-types.js";

const shaNames = new Set(["sha-256", "sha256"]);
const digestOf = (id: string, type: string) =>
  shaNames.has(type.toLowerCase()) ? sha256Hex(id.trim().toLowerCase()) : id;

const filled = (ids: CustomerIds): CustomerIds =>
  Object.fromEntries(
    Object.entries(ids).flatMap(([name, { authState, hashType, id }]) =>
      id
        ? [
            [
              name,
              {
                authState: authState ?? AuthState.UNKNOWN,
                id,
                ...(hashType && { hashType }),
              },
            ],
          ]
        : []
    )
  );
const normalize = (
  given: CustomerInput[string],
  hashType: string | undefined
): CustomerId => {
  const record = isString(given) ? { id: given } : given;
  const type = "hashType" in record ? record.hashType : hashType;
  return {
    ...(record.id && { id: type ? digestOf(record.id, type) : record.id }),
    ...(record.id && type && { hashType: type }),
    ...(isPresent(record.authState) && { authState: record.authState }),
  };
};

/** Signed-in identities that a page has given to the ID service. */
export const createIdentities = (store: VisitorStore) => {
  const sources: CustomerIds = {};
  const spaces: CustomerIds = {};
  let hash: string | undefined;
  let differs = false;

  const all = (): AllCustomerIds => {
    store.load();
    return { dataSources: filled(sources), nameSpaces: filled(spaces) };
  };
  const compare = () => {
    const { dataSources, nameSpaces } = all();
    const text = [dataSources, nameSpaces]
      .flatMap((group) =>
        Object.entries(group).map(
          ([name, { authState, id }]) => `${name}|${id}${authState || ""}`
        )
      )
      .join("|");
    hash = String(hashText(text));
    if (hash !== (store.get("MCCIDH") ?? "0")) {
      differs = true;
    }
  };
  const update = (
    ids: CustomerInput,
    hashType: string | undefined,
    assign: (name: string, input: CustomerInput[string], id: CustomerId) => void
  ) => {
    const entries = Object.entries(ids);
    if (!entries.length) {
      return false;
    }
    store.load();
    let type = hashType;
    for (const [name, input] of entries) {
      if (input) {
        type = !isString(input) && "hashType" in input ? input.hashType : type;
        assign(name, input, normalize(input, type));
      }
    }
    compare();
  };
  return {
    all,
    /** True while the ID service must learn about new identities. */
    get differs() {
      return differs;
    },
    get hash() {
      return hash;
    },
    setNamespaces: (ids: CustomerInput, hashType?: string) =>
      update(ids, hashType, (name, input, id) => {
        spaces[name] = id;
        if (!isString(input) && input.dataSource) {
          sources[input.dataSource] = id;
        }
      }),
    setSources: (ids: CustomerInput, hashType?: string) =>
      update(ids, hashType, (name, _, id) => {
        sources[name] = id;
      }),
    /** The ID service has been asked about the new identities. */
    shared() {
      differs = false;
    },
  };
};
