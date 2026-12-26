import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isEqual } from "./equal.js";
import type { Wire } from "./wire.js";

const identityNames = [
  "email",
  "phone",
  "nickname",
  "avatar",
  "company",
] as const;
export type IdentityName = (typeof identityNames)[number];

const cleanSegment = (value: Value) => {
  const text = (textOf(value) ?? "").trim().toLowerCase();
  return /^(?<quote>["']).*\k<quote>$/u.test(text) ? text.slice(1, -1) : text;
};

/** What the page tells Crisp about the visitor. Only changes are sent. */
export const createVisitor = (wire: Wire, onEmail: () => void) => {
  const identity = new Map<IdentityName, { extra: Fields; value: Value }>();
  let data: Fields = {};
  let segments: string[] = [];
  let joined = false;
  let pendingData: Fields = {};
  let pendingSegments: string[] = [];
  let cancelData: (() => void) | undefined;
  let cancelSegments: (() => void) | undefined;
  let knownData: Fields = {};
  let knownSegments: string[] = [];

  const sendIdentity = (name: IdentityName) => {
    const known = identity.get(name);
    if (known) {
      wire.socket.emit(`session:set_${name}`, {
        [name]: known.value,
        ...known.extra,
      });
    }
  };
  const flushData = () => {
    cancelData = undefined;
    const changed = Object.fromEntries(
      Object.entries(pendingData).filter(
        ([name, value]) => knownData[name] !== value
      )
    );
    pendingData = {};
    knownData = { ...knownData, ...changed };
    if (Object.keys(changed).length) {
      wire.socket.emit("session:set_data", { data: changed });
    }
  };
  const flushSegments = () => {
    cancelSegments = undefined;
    const added = pendingSegments.filter(
      (segment) => !knownSegments.includes(segment)
    );
    pendingSegments = [];
    knownSegments = [...knownSegments, ...added];
    if (added.length) {
      wire.socket.emit("session:set_segments", { segments: added });
    }
  };

  return {
    /** Compare what the page set before joining with what the service knows. */
    accept(reply: Fields) {
      joined = true;
      for (const name of identityNames) {
        const known = reply[name] ?? undefined;
        const current = identity.get(name);
        if (!current) {
          if (known !== undefined) {
            identity.set(name, { extra: {}, value: known });
          }
        } else if (!isEqual(current.value, known)) {
          sendIdentity(name);
        }
      }
      knownData = fieldsOf(reply.data);
      knownSegments = listOf(reply.segments).flatMap(
        (item) => textOf(item) ?? []
      );
      pendingData = { ...pendingData, ...data };
      pendingSegments = [...pendingSegments, ...segments];
      data = { ...knownData, ...data };
      segments = [...new Set([...knownSegments, ...segments])];
      cancelData?.();
      cancelSegments?.();
      flushData();
      flushSegments();
    },
    /** The service changed a value, for example after an operator edit. */
    adopt(name: IdentityName, value: Value) {
      identity.set(name, { extra: {}, value });
    },
    adoptData(value: Fields) {
      data = { ...value };
      knownData = { ...value };
    },
    adoptSegments(value: Value) {
      segments = listOf(value).flatMap((item) => textOf(item) ?? []);
      knownSegments = [...segments];
    },
    event(events: Fields[]) {
      wire.socket.emit("session:event", { events });
    },
    get: (name: IdentityName) => identity.get(name)?.value,
    getData: (name?: string) => (name ? data[name] : data),
    set(name: IdentityName, value: Value, extra: Fields = {}) {
      if (isEqual(identity.get(name)?.value, value)) {
        return;
      }
      identity.set(name, { extra, value });
      if (name === "email" && value) {
        onEmail();
      }
      if (joined) {
        sendIdentity(name);
      }
    },
    setData(values: Fields) {
      data = { ...data, ...values };
      if (joined) {
        pendingData = { ...pendingData, ...values };
        cancelData ??= wire.scope.timeout(flushData, 500);
      }
    },
    setSegments(values: readonly Value[], overwrite: boolean) {
      const cleaned = [...new Set(values.map(cleanSegment).filter(Boolean))];
      if (overwrite) {
        cancelSegments?.();
        cancelSegments = undefined;
        pendingSegments = [];
        const changed = !isEqual(cleaned.toSorted(), knownSegments.toSorted());
        segments = cleaned;
        knownSegments = cleaned;
        if (changed && cleaned.length && joined) {
          wire.socket.emit("session:set_segments", {
            overwrite: true,
            segments: cleaned,
          });
        }
        return;
      }
      segments = [...new Set([...segments, ...cleaned])];
      if (joined) {
        pendingSegments.push(...cleaned);
        cancelSegments ??= wire.scope.timeout(flushSegments, 500);
      }
    },
  };
};

export type Visitor = ReturnType<typeof createVisitor>;
