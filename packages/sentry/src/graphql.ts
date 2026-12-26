import { inspect, isPlain, isString, matchesAny, member } from "./detail.js";
import type { Detail, Pattern } from "./detail.js";
import type { BreadcrumbHint } from "./events.js";
import { names } from "./names.js";
import type { Integration } from "./options.js";
import { sentText } from "./request-body.js";

export interface GraphQLClientOptions {
  /** Addresses that receive GraphQL requests. */
  endpoints: Pattern[];
}
interface Operation {
  /** The query. A persisted request sends a hash instead. */
  document?: string;
  name?: string | undefined;
  persisted?: { hash: string; version: number };
  type?: string | undefined;
}

/** The name takes its own spaces along, so that a long run of them is read once. */
export const definition =
  /^\s*(?<type>query|mutation|subscription)(?:\s*(?<name>\w+))?\s*[{(]/u;
const documentKey = "graphql.document";
const hashKey = "graphql.persisted_query.hash.sha256";
const versionKey = "graphql.persisted_query.version";

const parsePayload = (text: string): Detail => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const readPersisted = (payload: Detail) => {
  const query = member(member(payload, "extensions"), "persistedQuery");
  const hash = member(query, "sha256Hash");
  const version = member(query, "version");
  return isString(hash) && Number.isFinite(version)
    ? { hash, version: Number(version) }
    : undefined;
};
const readOperation = (hint: BreadcrumbHint): Operation | undefined => {
  const text = sentText(hint);
  const payload = text ? parsePayload(text) : undefined;
  if (!isPlain(payload)) {
    return;
  }
  const { operationName, query } = payload;
  const name = isString(operationName) ? operationName : undefined;
  const persisted =
    name === undefined ? undefined : readPersisted(inspect(payload));
  const operation: Operation = { name };
  if (persisted) {
    operation.persisted = persisted;
  }
  if (isString(query)) {
    operation.document = query;
    if (!persisted) {
      const found = definition.exec(query)?.groups;
      operation.type = found?.type;
      operation.name = found?.name ?? name;
    }
  }
  return persisted || isString(query) ? operation : undefined;
};
const describe = ({ name, persisted, type }: Operation) => {
  if (persisted) {
    return `persisted ${name}`;
  }
  return name ? `${type} ${name}` : String(type);
};

const findOperation = (
  url: Detail,
  hint: BreadcrumbHint,
  endpoints: GraphQLClientOptions["endpoints"]
) =>
  isString(url) && matchesAny(url, endpoints) ? readOperation(hint) : undefined;

/** Name GraphQL requests after their operation. */
export const graphqlClientIntegration = ({
  endpoints,
}: GraphQLClientOptions): Integration => ({
  name: "GraphQLClient",
  setup(client) {
    const details = ({ document, persisted }: Operation) => ({
      ...(document !== undefined &&
        client.getDataCollectionOptions().graphQL.document && {
          [documentKey]: document,
        }),
      ...(persisted && {
        [hashKey]: persisted.hash,
        [versionKey]: persisted.version,
      }),
    });
    client.on("beforeOutgoingRequestSpan", (span, hint) => {
      const { attributes } = span.getSpanJSON();
      const { [names.method]: method, [names.url]: url } = attributes;
      const operation =
        attributes[names.op] === "http.client" && method
          ? findOperation(url, hint, endpoints)
          : undefined;
      if (!operation) {
        return;
      }
      if (!client.streaming) {
        span.updateName(
          `${String(method)} ${String(url)} (${describe(operation)})`
        );
      }
      span.setAttributes({
        "graphql.operation.name": operation.name,
        "graphql.operation.type": operation.type,
        ...details(operation),
      });
    });
    client.on("beforeOutgoingRequestBreadcrumb", (breadcrumb, hint) => {
      const { data } = breadcrumb;
      const operation =
        data && !data.graphql && findOperation(data.url, hint, endpoints);
      if (operation) {
        Object.assign(data, {
          "graphql.operation": describe(operation),
          ...details(operation),
        });
      }
    });
  },
});
