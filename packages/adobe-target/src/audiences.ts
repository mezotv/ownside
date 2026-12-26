import { fieldsOf } from "@ownside/core/values";

import type { Extension } from "./extension.js";
import type { FireImage } from "./images.js";
import { putCookie } from "./jar.js";
import type { Runtime } from "./runtime.js";

const secureOptions = () =>
  location.protocol === "https:"
    ? { sameSite: "none", secure: true }
    : undefined;

/** Deliver audience membership to the cookies and partners that the account chose. */
export const audiencesExtension = (
  { logger, signal }: Runtime,
  fireImage: FireImage
): Extension => ({
  hooks: {
    async response(response) {
      const destinations = response.payloads("activation:push");
      const specs = (type: string) =>
        destinations
          .filter((destination) => destination["type"] === type)
          .map((destination) => fieldsOf(destination["spec"]));
      for (const { domain, name, ttlDays, value } of specs("cookie")) {
        const options = {
          domain: String(domain ?? ""),
          expires: Number(ttlDays) || 10,
          ...secureOptions(),
        };
        logger.info("Setting cookie", { name, value, ...options });
        signal.throwIfAborted();
        putCookie(
          String(name),
          encodeURIComponent(String(value ?? "")),
          options
        );
      }
      await Promise.all(
        specs("url").map(async ({ hideReferrer, url }) => {
          if (await fireImage(String(url), Boolean(hideReferrer))) {
            logger.info(`URL destination succeeded: ${String(url)}`);
          }
        })
      );
      return { destinations: response.payloads("activation:pull") };
    },
  },
  name: "Audiences",
});
