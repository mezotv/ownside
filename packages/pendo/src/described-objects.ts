import type { Fields } from "@ownside/core/values";
import { fieldsOf, isText, listOf, parseValue } from "@ownside/core/values";

import type { Context } from "./context.js";
import { inOrder } from "./field-order.js";
import { checksumOf } from "./squeeze.js";

const storeName = "objectMetadata";
const place = { localOnly: true };
const most = 10;

/** Describe things of the page, such as a document. The same words are sent once. */
export const createObjectMetadata = ({ events, report, store }: Context) => {
  let known: Map<string, number> | undefined;
  const read = () =>
    new Map(
      listOf(parseValue(store.read(storeName, place)))
        .map((pair) => listOf(pair))
        .map(([key, checksum]) => [String(key), Number(checksum)] as const)
    );
  return (objectId: string, type: string, metadata: Fields) => {
    if (!isText(objectId) || !objectId || !isText(type) || !type) {
      report("objectMetadata requires a non-empty objectId and type.");
      return;
    }
    known ??= read();
    const key = JSON.stringify([objectId, type]);
    const checksum = checksumOf(JSON.stringify(fieldsOf(metadata)));
    const isSame = known.get(key) === checksum;
    known.delete(key);
    known.set(key, checksum);
    if (isSame) {
      return;
    }
    const [oldest] = known.keys();
    if (known.size > most && oldest !== undefined) {
      known.delete(oldest);
    }
    store.write(storeName, JSON.stringify([...known]), place);
    events.collect(
      "objectMetadata",
      inOrder("objectId type metadata", { metadata, objectId, type })
    );
    events.flushLater();
  };
};
