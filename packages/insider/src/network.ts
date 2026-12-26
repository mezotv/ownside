import { quietly } from "@ownside/core/async";
import { pendingWork } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import type { Fields, Value } from "@ownside/core/values";

export interface Reply {
  ok: boolean;
  status: number;
  text: string;
  timedOut: boolean;
}
interface PostOptions {
  body: string;
  headers?: Record<string, string>;
  /** The message tells Insider to stop, so it may leave after `close()`. */
  isRefusal?: boolean;
  timeout?: number;
}

const form = "application/x-www-form-urlencoded";
const tenMinutes = 600_000;
/** Send requests for one consent period and remember which are unfinished. */
export const createNetwork = (signal: AbortSignal) => {
  const work = pendingWork();
  let isClosed = false;
  const isSilent = () => isClosed || signal.aborted;
  const exchange = (
    url: string,
    options: Partial<PostOptions>,
    method: "GET" | "POST",
    receive?: (reply: Reply) => void
  ) => {
    if (options.isRefusal ? signal.aborted : isSilent()) {
      return;
    }
    const limit = AbortSignal.timeout(options.timeout ?? tenMinutes);
    const run = async () => {
      const { status, text } = await request({
        ...(options.body !== undefined && { body: options.body }),
        headers: options.headers ?? {},
        method,
        signal: AbortSignal.any([signal, limit]),
        url,
      });
      if (!isSilent()) {
        receive?.({
          ok: status >= 200 && status < 300,
          status,
          text,
          timedOut: status === 0 && limit.aborted,
        });
      }
    };
    void work.track(run());
  };
  const image = (url: string) => {
    const settled = Promise.withResolvers<null>();
    const pixel = new Image();
    for (const name of ["load", "error"]) {
      pixel.addEventListener(name, () => settled.resolve(null), { once: true });
    }
    // Withdrawal cannot recall an image, but flush() must not wait for it.
    signal.addEventListener("abort", () => settled.resolve(null), {
      once: true,
    });
    pixel.src = url;
    const wait = async () => {
      await settled.promise;
    };
    void work.track(wait());
  };
  return {
    /** Hand text to the browser, which delivers it even if the page closes. */
    beacon: (url: string, body?: BodyInit) =>
      !isSilent() && tryBeacon(url, body),
    /** Send nothing more and drop the replies that are still on their way. */
    close() {
      isClosed = true;
    },
    get(
      url: string,
      receive?: (reply: Reply) => void,
      options: Omit<PostOptions, "body"> = {}
    ) {
      exchange(url, options, "GET", receive);
    },
    get isClosed() {
      return isClosed;
    },
    /** Send JSON that the browser delivers even if the page closes. */
    leave(url: string, value: Fields, headers: Record<string, string>) {
      if (isSilent()) {
        return;
      }
      const run = async () => {
        await fetch(url, {
          body: JSON.stringify(value),
          headers: { "Content-Type": "application/json", ...headers },
          keepalive: true,
          method: "POST",
        });
      };
      void work.track(quietly(run()));
    },
    pixel(url: string) {
      if (!isSilent()) {
        image(url);
      }
    },
    post(url: string, options: PostOptions, receive?: (reply: Reply) => void) {
      exchange(
        url,
        { ...options, headers: { "Content-Type": form, ...options.headers } },
        "POST",
        receive
      );
    },
    postJson(
      url: string,
      value: Fields | Value[],
      options: Omit<PostOptions, "body"> = {},
      receive?: (reply: Reply) => void
    ) {
      exchange(
        url,
        {
          ...options,
          body: JSON.stringify(value),
          headers: { "Content-Type": "application/json", ...options.headers },
        },
        "POST",
        receive
      );
    },
    settled: work.settled,
    signal,
  };
};
export type Network = ReturnType<typeof createNetwork>;
