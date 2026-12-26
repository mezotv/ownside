import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import { parseFields, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Bundle } from "./bundle-builder.js";
import type { Hosts } from "./hosts.js";
import type { SocketTransport } from "./socket.js";
import { recordingVersion } from "./version.js";

/** The page view that bundles belong to. */
export interface PageIds {
  isNewSession: boolean;
  organization: string;
  pageId: string;
  /** The time of the page view, which the server or this page gave. */
  pageStart: number | undefined;
  sessionId: string;
  userId: string;
  /** Bundles with IDs from the browser go to another address. */
  version: string | undefined;
}

export interface BundleRequest extends PageIds {
  bundle: Bundle;
  /** Milliseconds between the last event and the upload of a saved bundle. */
  delay?: number | undefined;
  idle?: number | undefined;
  /** The time in the reply to the bundle before. */
  previous?: number | undefined;
}

const text = { "Content-Type": "text/plain" };

export const bundlePath = (
  { bundle, delay, idle, previous, ...ids }: BundleRequest,
  compressed = false
) => {
  // oxlint-disable-next-line sort-keys -- Keep the order of the original.
  const parameters = new URLSearchParams({
    OrgId: ids.organization,
    UserId: ids.userId,
    SessionId: ids.sessionId,
    PageId: ids.pageId,
    Seq: String(bundle.seq),
    ClientTime: String(Date.now()),
    CompiledVersion: recordingVersion,
  });
  const optional: [string, number | string | undefined][] = [
    ["PageStart", ids.pageStart],
    ["PrevBundleTime", previous],
    ["LastActivity", idle],
    ["IsNewSession", ids.isNewSession ? "true" : undefined],
    ["DeltaT", delay],
    ["ContentEncoding", compressed ? "gzip" : undefined],
  ];
  for (const [name, value] of optional) {
    if (value !== undefined) {
      parameters.set(name, String(value));
    }
  }
  const version = ids.version === "v2" ? "/v2" : "";
  return `/rec/bundle${version}?${parameters}`;
};

const compress = async (body: string) => {
  const stream = new Blob([body])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
};

/** The recording service of Fullstory. */
export class Server {
  compressed = false;
  /** Bundles go to the server that knows the session. */
  recorder: string;
  readonly #hosts: Hosts;
  readonly #signal: AbortSignal;
  readonly #socket: SocketTransport | undefined;
  /** The characters of all bundles that arrived. */
  #uploaded = 0;

  /**
   * The signal ends when the visitor withdraws consent. From then on nothing is sent, not even
   * what was already being prepared. With a socket, page views and bundles use it. Everything
   * else still uses requests.
   */
  constructor(hosts: Hosts, signal: AbortSignal, socket?: SocketTransport) {
    this.#hosts = hosts;
    this.#signal = signal;
    this.#socket = socket;
    this.recorder = hosts.recorder;
  }

  useSubdomain(name: string) {
    this.recorder = this.recorder.replace(/^rs\./u, `${name}.`);
  }

  async settings(organization: string, preview: boolean, signal: AbortSignal) {
    const path = `/s/settings/${organization}/v1/web`;
    const hosts = preview
      ? [`${this.#hosts.recorder}${path}?previewMode=true`]
      : [`${this.#hosts.edge}${path}`, `${this.#hosts.recorder}${path}`];
    for (const address of hosts) {
      // oxlint-disable-next-line no-await-in-loop -- The second host only answers for the first.
      const reply = await request({
        method: "GET",
        signal,
        url: `https://${address}`,
      });
      const fields = reply.status === 200 ? parseFields(reply.text) : undefined;
      if (fields || signal.aborted) {
        return fields;
      }
    }
  }

  async page(body: Fields, signal: AbortSignal) {
    if (this.#socket) {
      return await this.#socket.page(this.recorder, body);
    }
    const reply = await request({
      body: JSON.stringify(body),
      credentials: true,
      headers: text,
      signal,
      url: `https://${this.recorder}/rec/page`,
    });
    return { fields: parseFields(reply.text), status: reply.status };
  }

  async bundle(upload: BundleRequest, host = this.recorder) {
    const { body, seq } = upload.bundle;
    if (this.#socket) {
      return await this.#socket.bundle(this.recorder, {
        Bundle: parseFields(body),
        DeltaT: upload.delay,
        OrgId: upload.organization,
        PageId: upload.pageId,
        PageStart: upload.pageStart,
        PrevBundleTime: upload.previous,
        Seq: seq,
        SessionId: upload.sessionId,
        UserId: upload.userId,
      });
    }
    const bytes = this.compressed ? await compress(body) : body;
    const reply = await request({
      body: bytes,
      headers: text,
      signal: this.#signal,
      url: `https://${host}${bundlePath(upload, this.compressed)}`,
    });
    this.#uploaded += reply.status === 200 ? body.length : 0;
    return {
      fields: parseFields(reply.text),
      size: this.#uploaded,
      status: reply.status,
    };
  }

  /** Send a bundle while the page closes. */
  bundleBeacon(upload: BundleRequest) {
    if (this.#signal.aborted) {
      return;
    }
    tryBeacon(
      `https://${this.recorder}${bundlePath(upload)}&SkipResponseBody=true`,
      upload.bundle.body
    );
  }

  /** Report that a visit began whose recording waits until the visitor stays. */
  async visit({ organization, sessionId, userId }: PageIds, referrer: string) {
    await request({
      body: JSON.stringify({ referrer }),
      headers: text,
      signal: this.#signal,
      url: `https://${this.recorder}/rec/beacon?${new URLSearchParams({ orgId: organization, sessionId, userId })}`,
    });
  }

  /** Ask which resources are missing. */
  async missing(body: Fields): Promise<Value> {
    const reply = await request({
      body: JSON.stringify(body),
      headers: text,
      signal: this.#signal,
      url: `https://${this.recorder}/rec/queryResources`,
    });
    return reply.status === 200 ? parseValue(reply.text) : undefined;
  }

  async resource(body: FormData) {
    const reply = await request({
      body,
      signal: this.#signal,
      url: `https://${this.recorder}/rec/uploadResource`,
    });
    return reply.status === 200 ? parseFields(reply.text) : undefined;
  }
}

/** The service refuses the page view for good, unlike a failure of the network. */
export const isRefusal = (status: number) =>
  status === 202 || status === 206 || (status >= 400 && status !== 502);

const second = 1000;
const longestWait = 300 * second;
/** Wait longer after each failure, and not at the same time as other pages. */
export const retryDelay = (failures: number) =>
  Math.min(longestWait, 5 * second * 2 ** failures) * (1 + Math.random() / 4);
