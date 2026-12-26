import { replyText } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isText,
  parseFields,
  textOf,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import { postsData, dataAddress } from "./deliver.js";
import { inOrder } from "./field-order.js";
import { day } from "./numbers.js";
import { accountParameter, isPartner } from "./partner.js";
import { squeeze } from "./squeeze.js";
import { version } from "./version.js";

const cacheName = "segmentFlagsCache";
const lifetime = 30 * day;
const place = { localOnly: true };
const longestAnswer = 1024 * 1024;
const loadFailure = "Error requesting new segment flags";

/** Ask which segments the visitor is in, when the page wants to know. */
export const watchSegmentFlags = (context: Context) => {
  const { address, apiKey, config, host, hub, identity, metadata, report } =
    context;
  const { signal, signed, store } = context;
  let flags: Fields = {};
  let hash: string | undefined;
  let isKnown = false;
  let isReady = false;
  let latest = 0;
  const names = () => Object.keys(flags);
  const isSame = (next: Fields) => {
    const wanted = Object.keys(next);
    return (
      wanted.length === names().length &&
      wanted.every((name) => next[name] === flags[name])
    );
  };
  const receive = (answer: Fields) => {
    const next = Array.isArray(answer.segmentFlags)
      ? Object.fromEntries(
          answer.segmentFlags.map((name) => [String(name), true])
        )
      : fieldsOf(answer.flags);
    const changed = !isSame(next);
    const timestamp = Date.now();
    flags = next;
    hash = textOf(answer.hash);
    if (identity.persists()) {
      store.write(
        cacheName,
        JSON.stringify(
          inOrder("flags timestamp hash", {
            flags,
            hash: hash ?? null,
            timestamp,
          })
        ),
        { ...place, lifetime }
      );
    }
    if (!isKnown) {
      isKnown = true;
      hub.trigger("segmentFlagsReady", {
        cacheTimestamp: timestamp,
        flags: names(),
        fromCache: false,
      });
    } else if (changed) {
      hub.trigger("segmentFlagsUpdated", names());
    }
  };
  const load = async () => {
    latest += 1;
    const request = latest;
    const id = String(request);
    const jzb = squeeze(
      inOrder("visitorId accountId metadata url", {
        accountId: identity.account(),
        metadata: metadata.current(),
        url: address.current(),
        visitorId: identity.visitor(),
      })
    );
    const parameters = {
      ct: Date.now(),
      id,
      jzb,
      v: version,
      ...(isPartner(config)
        ? accountParameter(identity.account(), config.value("oemAccountId"))
        : undefined),
    };
    const signature = signed.current();
    try {
      const { jzb: events, ...rest } = parameters;
      const response = postsData(config, jzb, signature)
        ? await fetch(dataAddress(host, "segmentflag.json", apiKey, rest), {
            body: JSON.stringify({ events, ...signature }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
            signal,
          })
        : await fetch(
            dataAddress(host, "segmentflag.json", apiKey, parameters),
            { signal }
          );
      const answer = response.ok
        ? parseFields((await replyText(response, longestAnswer, signal)) ?? "")
        : undefined;
      if (signal.aborted) {
        return;
      }
      if (!answer) {
        throw new Error(`Received status code ${response.status}`);
      }
      if (request === latest && (!isText(answer.id) || answer.id === id)) {
        receive(answer);
      }
    } catch (error) {
      if (!signal.aborted) {
        report(loadFailure, errorOf(error));
        hub.trigger("segmentFlagsError", loadFailure);
      }
    }
  };
  const reload = () => {
    if (isReady && context.consent.allowsIdentity()) {
      void load();
    }
  };
  if (config.flag("requestSegmentFlags")) {
    const kept = identity.persists()
      ? parseFields(store.read(cacheName, place))
      : undefined;
    if (isFields(kept?.flags)) {
      flags = fieldsOf(kept.flags);
      hash = textOf(kept.hash);
      isKnown = true;
      hub.trigger("segmentFlagsReady", {
        cacheTimestamp: kept.timestamp ?? null,
        flags: names(),
        fromCache: true,
      });
    }
    hub.on("ready", () => {
      isReady = true;
      reload();
    });
    hub.on("identify", reload);
    hub.on("metadata", reload);
    hub.on("eventCaptured", ({ tracked }) => {
      if (hash) {
        tracked.segmentFlagsHash = hash;
      }
    });
  }
  return {
    names,
    /** True, false, or the value that the server gave the flag. */
    read: (name: string) => flags[name] ?? false,
  };
};
export type SegmentFlags = ReturnType<typeof watchSegmentFlags>;
