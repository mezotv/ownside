import { objectOf } from "./detail.js";

export interface DsnParts {
  protocol: string;
  publicKey: string;
  pass: string;
  host: string;
  port: string;
  path: string;
  projectId: string;
}
/** A DSN as text or as its parts. */
export type DsnLike = string | (Partial<DsnParts> & { host: string });

const pattern =
  /^(?<protocol>\w+):\/\/(?<publicKey>\w+)(?::(?<pass>\w+)?)?@(?<host>\[[:.%\w]+\]|[\w.-]+)(?::(?<port>\d+))?\/(?<location>.+)/u;

const readText = (text: string): DsnParts | undefined => {
  const groups = pattern.exec(text)?.groups;
  if (!groups) {
    // Every page that misconfigures the DSN needs to see this, not only debug builds.
    console.error(`Invalid Sentry Dsn: ${text}`);
    return;
  }
  const segments = (groups.location ?? "").split("/");
  const last = segments.pop() ?? "";
  return {
    host: groups.host ?? "",
    pass: groups.pass ?? "",
    path: segments.join("/"),
    port: groups.port ?? "",
    projectId: /^\d+/u.exec(last)?.[0] ?? last,
    protocol: groups.protocol ?? "",
    publicKey: groups.publicKey ?? "",
  };
};

/** Read and check a DSN. An invalid DSN gives undefined. */
export const makeDsn = (from: DsnLike): DsnParts | undefined => {
  const parts =
    Object(from) === from
      ? {
          host: "",
          pass: "",
          path: "",
          port: "",
          projectId: "",
          protocol: "",
          publicKey: "",
          ...objectOf<Partial<DsnParts>, typeof from>(from),
        }
      : readText(String(from));
  const valid =
    parts &&
    parts.publicKey &&
    parts.host &&
    /^\d+$/u.test(parts.projectId) &&
    ["http", "https"].includes(parts.protocol);
  return valid ? parts : undefined;
};

export const dsnToString = (dsn: DsnParts) => {
  const port = dsn.port ? `:${dsn.port}` : "";
  const path = dsn.path ? `${dsn.path}/` : "";
  return `${dsn.protocol}://${dsn.publicKey}@${dsn.host}${port}/${path}${dsn.projectId}`;
};

export const apiBase = (dsn: DsnParts) => {
  const port = dsn.port ? `:${dsn.port}` : "";
  const path = dsn.path ? `/${dsn.path}` : "";
  return `${dsn.protocol}://${dsn.host}${port}${path}/api/`;
};

export const envelopeEndpoint = (
  dsn: DsnParts,
  tunnel: string | undefined,
  client: string | undefined
) => {
  if (tunnel) {
    return tunnel;
  }
  const query = new URLSearchParams([
    ["sentry_version", "7"],
    ["sentry_key", dsn.publicKey],
  ]);
  if (client) {
    query.set("sentry_client", client);
  }
  return `${apiBase(dsn)}${dsn.projectId}/envelope/?${query}`;
};

export const orgIdFromHost = (host: string | undefined) =>
  /^o(?<id>\d+)\./u.exec(host ?? "")?.groups?.id;
