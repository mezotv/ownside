import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { Batcher } from "./batcher.js";
import { kinds } from "./kinds.js";
import type { Server } from "./server.js";

/** What a resource is for. */
export const resourceTypes = {
  canvas: 5,
  css: 1,
  image: 3,
  inCss: 2,
  other: 6,
  svg: 4,
} as const;

const interval = 50;
const maximumSize = 6_000_000;

interface Resource {
  blob: Blob;
  hash: string;
  type: number;
  url: string;
}

const sha1 = async (blob: Blob) => {
  const digest = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
  return btoa(String.fromCodePoint(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
};

/** Addresses that only this browser can open. */
const isLocal = ({ host, hostname, protocol }: URL) =>
  protocol === "blob:" ||
  (/^(?:localhost|127\.0\.0\.1|\[::1\])$/u.test(hostname) &&
    protocol === location.protocol &&
    host === location.host);

export interface ResourceOptions {
  enabled: boolean;
  organization: string;
  record: (kind: number, args: Value[]) => void;
  server: Server;
  signal: AbortSignal;
}

/** Upload images and styles that the replay could not load from their address. */
export class ResourceUploader {
  readonly #options: ResourceOptions;
  readonly #seen = new Set<string>();
  readonly #batch: Batcher<Resource>;

  constructor(options: ResourceOptions) {
    this.#options = options;
    this.#batch = new Batcher(options.signal, interval, (resources) => {
      void this.#upload(resources);
    });
  }

  get enabled() {
    return this.#options.enabled;
  }

  async add(address: string, type: number) {
    const url = URL.parse(address, document.baseURI);
    if (
      !this.enabled ||
      !url ||
      !isLocal(url) ||
      this.#seen.has(url.href) ||
      !crypto.subtle
    ) {
      return;
    }
    this.#seen.add(url.href);
    try {
      const { signal } = this.#options;
      const reply = await fetch(url, { signal });
      const blob = await reply.blob();
      if (reply.ok && blob.size > 0 && blob.size <= maximumSize) {
        const hash = await sha1(blob);
        this.#batch.add({ blob, hash, type, url: url.href });
      }
    } catch {
      // The page may have revoked the address already.
    }
  }

  /** Upload data that has no address, and name it by its hash. */
  async addBlob(blob: Blob, type: number) {
    if (blob.size === 0 || !crypto.subtle) {
      return;
    }
    const hash = await sha1(blob);
    const url = `https://data-url.fs.invalid/sha1/${hash}`;
    if (this.enabled && !this.#seen.has(url)) {
      this.#seen.add(url);
      this.#batch.add({ blob, hash, type, url });
    }
    return url;
  }

  async #upload(resources: Resource[]) {
    const { organization, server } = this.#options;
    // oxlint-disable-next-line sort-keys -- Keep the order of the original.
    const replies = await server.missing({
      OrgId: organization,
      HashesByAlgorithm: {
        fsnv: [],
        sha1: [...new Set(resources.map(({ hash }) => hash))],
      },
    });
    for (const reply of listOf(replies)) {
      const { QueryHash } = fieldsOf(reply);
      for (const resource of resources) {
        if (resource.hash === QueryHash) {
          // oxlint-disable-next-line no-await-in-loop -- Uploads must not compete with the page.
          await this.#deliver(resource, fieldsOf(reply));
        }
      }
    }
  }

  async #deliver(
    { blob, hash, type, url }: Resource,
    { CanonicalHash, Found }: Fields
  ) {
    const { organization, record, server, signal } = this.#options;
    let stored = Found ? textOf(fieldsOf(CanonicalHash).Hash) : undefined;
    if (!stored && !signal.aborted) {
      const form = new FormData();
      for (const [name, value] of [
        ["orgId", organization],
        ["baseUrl", url],
        ["resourceType", String(type)],
        ["forceLocalResources", "false"],
        ["forced", "false"],
        ["sha1Hash", hash],
      ] as const) {
        form.append(name, value);
      }
      form.append("contents", blob, "blob");
      const reply = await server.resource(form);
      stored = textOf(reply?.Hash);
    }
    if (stored) {
      record(kinds.resource, ["url", url, stored]);
    }
  }
}
