import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { Categories } from "./opt-in.js";
import type {
  CommandRequest,
  ConsentData,
  OptIn,
  OptInPlugin,
} from "./opt-in.js";
import { namedMembers } from "./page.js";
import type { Page } from "./page.js";

type Reply = (data: Value, worked: boolean) => void;
type ConsentCommand = (
  command: string,
  version: number,
  reply: Reply,
  parameter?: number[]
) => void;
type Answer = NonNullable<CommandRequest["callback"]>;
/** Adobe's number in the vendor list, and the purposes that it needs. */
const vendor = 565;
const purposes = [1, 10];
const governed = [Categories.AAM, Categories.ECID];

const granted = (group: Value, id: number) => {
  const consents = isFields(group) ? group.consents : undefined;
  return isFields(consents) && consents[id] === true;
};
const allows = (data: Fields) =>
  granted(data.vendor, vendor) &&
  purposes.every((purpose) => granted(data.purpose, purpose));

const table = Array.from({ length: 256 }, (_, start) => {
  let value = start;
  for (let bit = 0; bit < 8; bit += 1) {
    const half = Math.floor(value / 2);
    // oxlint-disable-next-line no-bitwise -- CRC-32 is defined on bits.
    value = value % 2 ? (half ^ 0xed_b8_83_20) >>> 0 : half;
  }
  return value;
});
/** The stored hash that tells whether the consent string has changed. */
export const consentHash = (text: string) => {
  let value = 0xff_ff_ff_ff;
  for (const byte of new TextEncoder().encode(text)) {
    // oxlint-disable-next-line no-bitwise -- CRC-32 is defined on bits.
    value = ((value >>> 8) ^ (table[(value ^ byte) & 255] ?? 0)) >>> 0;
  }
  // oxlint-disable-next-line no-bitwise -- CRC-32 is defined on bits.
  return ((value ^ 0xff_ff_ff_ff) >>> 0).toString(32);
};

/** Find the consent platform on this page or in an embedding frame. */
const findPlatform = ({ host, signal }: Page): ConsentCommand | undefined => {
  // SAFETY: The IAB framework defines the parameters of this function.
  const own = namedMembers(host).__tcfapi as ConsentCommand | undefined;
  if (own) {
    return own;
  }
  let frame: Window = host;
  let found: Window | undefined;
  while (frame !== host.top && !found) {
    frame = frame.parent;
    try {
      if ("__tcfapiLocator" in frame.frames) {
        found = frame;
      }
    } catch {
      // Another origin hides its frames. The platform may be further out.
    }
  }
  if (!found) {
    return;
  }
  const target = found;
  const replies = new Map<string, Reply>();
  host.addEventListener(
    "message",
    ({ data, source }: MessageEvent<Value>) => {
      const answer =
        source === target && isFields(data) ? data.__tcfapiReturn : undefined;
      if (isFields(answer)) {
        const id = String(answer.callId);
        replies.get(id)?.(answer.returnValue, answer.success === true);
        replies.delete(id);
      }
    },
    { signal }
  );
  return (command, version, reply, parameter) => {
    const callId = String(Math.random());
    replies.set(callId, reply);
    target.postMessage(
      { __tcfapiCall: { callId, command, parameter, version } },
      "*"
    );
  };
};

/** Read consent from an IAB TCF 2 platform and apply it to the opt-in service. */
export const createConsentFramework = (page: Page): OptInPlugin => {
  let known: ConsentData | undefined;
  let optIn: OptIn | undefined;
  const waiting: Answer[] = [];

  const fetch = (answer: Answer, timeout?: number) => {
    let settled = false;
    let cancel: (() => void) | undefined;
    const settle: Answer = (error, data) => {
      if (!settled) {
        settled = true;
        cancel?.();
        answer(error, data);
      }
    };
    if (timeout !== undefined) {
      cancel = page.later(timeout, () =>
        settle(new Error("The call took longer than you wanted!"))
      );
    }
    if (known) {
      settle(null, known);
      return;
    }
    waiting.push(settle);
    findPlatform(page)?.(
      "getTCData",
      2,
      (data, worked) => {
        if (worked && isFields(data)) {
          const text = String(data.tcString);
          const hash = consentHash(text);
          known = {
            ...data,
            consentString: text,
            hasConsentChangedSinceLastCmpPull:
              optIn?.getMemoizedContent("iabConsentHash") !== hash,
          };
          optIn?.memoizeContent({ iabConsentHash: hash });
        }
        for (const listener of waiting.splice(0)) {
          listener(null, known);
        }
      },
      [vendor]
    );
  };
  return {
    commands: {
      fetchConsentData: ({ timeout }, answer) =>
        fetch(answer, timeout === undefined ? undefined : Number(timeout)),
    },
    name: "iabPlugin",
    onRegister(service) {
      optIn = service;
      fetch((failure, data) => {
        if (failure || !data) {
          return;
        }
        const allowed = allows(data);
        for (const category of governed) {
          (allowed ? service.approve : service.deny)(category, true);
        }
        service.complete();
      });
    },
  };
};
