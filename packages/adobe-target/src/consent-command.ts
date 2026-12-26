import { fieldsOf, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { fnvHex, sortKeys } from "./data.js";
import type { Extension } from "./extension.js";
import { getCookie, orgCookie, orgKey, removeCookie } from "./jar.js";
import { accepted } from "./options.js";
import { createRequest } from "./requests.js";
import type { ConfigOverrides } from "./requests.js";
import type { Runtime } from "./runtime.js";
import {
  anything,
  exactRecord,
  identityMap,
  list,
  overrides,
  required,
} from "./schema.js";
import { pageStore } from "./storage.js";

/** One consent string, such as Adobe's own format or an IAB string. */
export interface ConsentObject extends Fields {
  standard: string;
  value?: Fields | string;
  version: string;
}
export interface SetConsentOptions {
  consent: ConsentObject[];
  edgeConfigOverrides?: ConfigOverrides;
  identityMap?: Fields;
}

const keyOf = ({ standard, version }: ConsentObject) =>
  `${standard}.${version}`;
const hashOf = ({ standard: _standard, version: _version, ...rest }: Fields) =>
  fnvHex(JSON.stringify(sortKeys(rest)));

/** Send consent choices and follow the answer that the service stores. */
export const consentExtension = (runtime: Runtime): Extension => {
  const { config, consent, edge, signal } = runtime;
  const cookie = orgCookie(config.orgId, "consent");
  const sent = pageStore(
    "localStorage",
    `${orgKey(config.orgId)}.consentHashes.`,
    signal
  );
  const stored = () =>
    (getCookie(cookie) ?? "")
      .split(";")
      .map((pair) => pair.split("="))
      .find(([purpose]) => purpose === "general")?.[1];
  let choice = stored();
  const identified = Boolean(getCookie(orgCookie(config.orgId, "identity")));
  if (!identified || choice === undefined) {
    sent.clear();
  }
  // A choice without a visitor belongs to someone the service no longer knows.
  if (!identified) {
    // After a refusal the cookie with the visitor's choice stays.
    if (!signal.aborted) {
      removeCookie(cookie);
    }
    choice = undefined;
  }
  consent.set(
    choice ?? config.defaultConsent,
    choice === undefined ? "default" : "initial"
  );

  let queued = 0;
  let latest = Promise.resolve();
  const follow = () => {
    const current = queued === 0 ? stored() : undefined;
    if (current !== undefined) {
      consent.set(current, "new");
    }
  };
  const submit = async ({
    consent: choices,
    edgeConfigOverrides,
    identityMap: identities,
  }: SetConsentOptions) => {
    const request = createRequest({
      action: "privacy/set-consent",
      content: { consent: choices },
      identityPath: "identityMap",
      overrides: [config.edgeConfigOverrides, edgeConfigOverrides],
    });
    for (const [namespace, entries] of Object.entries(identities ?? {})) {
      for (const entry of listOf(entries)) {
        request.addIdentity(namespace, fieldsOf(entry));
      }
    }
    await edge.send(request);
  };
  const setConsent = async (options: SetConsentOptions) => {
    consent.suspend();
    const { consent: choices } = options;
    const previous = latest;
    const work = async () => {
      await Promise.allSettled([previous]);
      try {
        const changed = choices.some(
          (item) => sent.read(keyOf(item)) !== hashOf(item)
        );
        if (changed) {
          await submit(options);
        }
      } finally {
        queued -= 1;
      }
    };
    queued += 1;
    latest = work();
    try {
      await latest;
      for (const item of choices) {
        sent.write(keyOf(item), hashOf(item));
      }
    } finally {
      follow();
    }
  };
  return {
    commands: {
      setConsent: {
        rule: required(
          exactRecord({
            consent: required(list(anything, { filled: true })),
            edgeConfigOverrides: overrides,
            identityMap,
          })
        ),
        run: async (options) => {
          await setConsent(accepted<SetConsentOptions>(options));
        },
      },
    },
    hooks: {
      failure: follow,
      response() {
        follow();
        return null;
      },
    },
    name: "Consent",
  };
};
