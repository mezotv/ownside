import { pendingWork } from "@ownside/core/client";
import { request } from "@ownside/core/request";

const finish = async (reply: Promise<boolean>) => {
  await reply;
};

/** Send requests for one consent period and remember which are unfinished. */
export const createNetwork = (signal: AbortSignal) => {
  const work = pendingWork();
  return {
    /** Request an image, the way Attentive counts events. */
    pixel(url: string) {
      if (signal.aborted) {
        return;
      }
      const settled = Promise.withResolvers<boolean>();
      const image = new Image(1, 1);
      for (const name of ["load", "error"]) {
        image.addEventListener(name, () => settled.resolve(true), {
          once: true,
        });
      }
      // Withdrawal cannot recall an image, but flush() must not wait for it.
      signal.addEventListener("abort", () => settled.resolve(false), {
        once: true,
      });
      image.src = url;
      void work.track(finish(settled.promise));
    },
    post(url: string, body: string, headers: Record<string, string>) {
      if (signal.aborted) {
        return;
      }
      const send = async () => {
        await request({ body, headers, signal, url });
      };
      void work.track(send());
    },
    settled: work.settled,
    signal,
    track: work.track,
  };
};
export type Network = ReturnType<typeof createNetwork>;
