import { arson } from "./arson.js";
import { clean } from "./clean.js";
import { createBodyDedup } from "./dedup.js";
import type { BodySource } from "./dedup.js";
import { describeChange } from "./delta.js";
import { limitAttribute, limitImages } from "./images.js";
import { arrayOf, isPrimitive, isString, itemsOf, member } from "./items.js";
import type { Item, Items } from "./items.js";
import { encodeMessage } from "./protobuf.js";
import type { MessageName } from "./schema.js";
import { createStreams } from "./streams.js";
import type { Streams } from "./streams.js";

export interface StackEntry {
  columnNumber?: number | undefined;
  fileName?: string | undefined;
  functionName?: string | undefined;
  lineNumber?: number | undefined;
}
export interface RecordedEvent {
  canSkipAssetCache?: boolean;
  causalSeqIDs: number[];
  data: Items;
  seqID: number;
  sessionID: number;
  stackTrace?: StackEntry[] | undefined;
  threadID: number;
  time: number;
  timeOffset: number;
  type: MessageName;
}
export interface EventSession {
  recordingID: string;
  sessionID: number;
  tabID: string;
}
export interface EncodedEvent {
  bytes: Uint8Array;
  session: EventSession;
  source?: BodySource;
  /** Why the event was replaced by a marker. Recording ends after it. */
  truncated?: string;
  type: MessageName;
  /** The redux state passes the size that needs a warning, or the one that ends capture. */
  redux?: "large" | "too large";
}

/** The number of the web in the list of platforms. */
const webPlatform = 1;
const longestEvent = 10_444_800;
const longestRedux = 4_177_920;
const largeRedux = 1_000_000;
const networkHelp = "https://docs.logrocket.com/reference/network";
const reduxHelp = "https://docs.logrocket.com/reference/redux-logging";

const styleFields = [
  "localContents",
  "propertyValue",
  "ruleText",
  "sheetContents",
  "snapshot",
];

/** Limit the inline images and attributes of a serialized node and its children. */
const limitNode = (node: Item, time: number, streams: Streams) => {
  const { documentFragmentInfo, documentInfo, elementInfo, textInfo } =
    itemsOf(node);
  const text = itemsOf(textInfo);
  if (isString(text.textContent)) {
    text.textContent = limitImages(text.textContent, time, streams);
  }
  const attributes = itemsOf(member(elementInfo, "attributes"));
  for (const [name, value] of Object.entries(attributes)) {
    if (isString(value)) {
      attributes[name] = limitAttribute(name, value, time, streams);
    }
  }
  for (const holder of [documentFragmentInfo, documentInfo, elementInfo]) {
    for (const child of arrayOf(member(holder, "childNodes"))) {
      limitNode(child, time, streams);
    }
  }
};
const limitStyles = (record: Items, time: number, streams: Streams) => {
  for (const name of styleFields) {
    const value = record[name];
    if (isString(value)) {
      record[name] = limitImages(value, time, streams);
    }
  }
};
const limitContents = (
  type: MessageName,
  data: Items,
  time: number,
  streams: Streams
) => {
  switch (type) {
    case "browser.BatchStyleChangeEvent": {
      for (const change of arrayOf(data.changes)) {
        limitStyles(itemsOf(change), time, streams);
      }
      break;
    }
    case "browser.ConstructedStyleSheetEvent":
    case "browser.StyleChangeEvent":
    case "browser.StyleContents": {
      limitStyles(data, time, streams);
      break;
    }
    case "browser.NodeChangeEvent": {
      for (const change of arrayOf(data.text).map(itemsOf)) {
        if (isString(change.textContent)) {
          change.textContent = limitImages(change.textContent, time, streams);
        }
      }
      for (const added of arrayOf(data.addedOrMoved)) {
        limitNode(member(added, "nodeData"), time, streams);
      }
      for (const change of arrayOf(data.attributes)) {
        const attributes = itemsOf(member(change, "attributes"));
        for (const [name, value] of Object.entries(attributes)) {
          if (isString(value)) {
            attributes[name] = limitAttribute(name, value, time, streams);
          }
        }
      }
      break;
    }
    case "browser.NodeInitEvent": {
      limitNode(data.rootNode, time, streams);
      break;
    }
    case "browser.ShadowInitEvent": {
      limitNode(data.shadowRootNode, time, streams);
      break;
    }
    default: {
      break;
    }
  }
};

/** The start of a value that is too large, followed by an explanation. */
const shorten = (value: Item, fallback: string, notice: string) => {
  let text = value;
  if (!isPrimitive(value)) {
    try {
      text = JSON.stringify(value);
    } catch {
      text = Object.prototype.toString.call(value);
    }
  }
  return isString(text) ? `${text.slice(0, 1000)} ${notice}` : fallback;
};

const tooLargeReason = (type: MessageName) => {
  if (type === "network.RequestEvent" || type === "network.ResponseEvent") {
    const kind = type === "network.RequestEvent" ? "request" : "response";
    return `Network ${kind} too large (> 10MB). Consider sanitizing: ${networkHelp}`;
  }
  return `Payload too large (> 10MB). Event: lr.${type}`;
};

/** Wrap an event in the list that forms one upload buffer. */
const pack = (event: RecordedEvent, type = event.type, data = event.data) =>
  encodeMessage("EventList", {
    events: [
      {
        ...(event.canSkipAssetCache && { canSkipAssetCache: true }),
        causalSeqIDs: event.causalSeqIDs,
        data: encodeMessage(type, data),
        platformType: "WEB",
        seqID: event.seqID,
        sessionID: event.sessionID,
        stackTrace: event.stackTrace?.map((entry) => ({ ...entry })),
        threadID: event.threadID,
        time: event.time,
        timeOffset: event.timeOffset,
        type: `lr.${type}`,
      },
    ],
  });
/** Turn events into upload buffers, within the size limits of the ingestion server. */
export const createEncoder = () => {
  const streams = createStreams();
  const dedup = createBodyDedup();
  const stores = new Map<string, { sessionID?: number; state: Item }>();
  const stoppedRedux = new Set<string>();

  /** Send the first state of a store in full, and later ones as a change. */
  const trackStore = ({ data, sessionID, type }: RecordedEvent) => {
    const id = String(data.storeId);
    if (type === "redux.InitialState") {
      stores.set(id, { sessionID, state: data.state });
      return;
    }
    const known = stores.get(id);
    const state = data.stateDelta;
    stores.set(id, { sessionID, state });
    if (!known) {
      data.state = state;
      data.stateDelta = null;
      return;
    }
    if (known.sessionID !== sessionID) {
      data.state = known.state;
    }
    data.stateDelta = describeChange({ o: known.state }, { o: state }) ?? null;
  };
  const encodeRedux = (event: RecordedEvent, session: EventSession) => {
    const key = `${session.recordingID}/${session.sessionID}/${session.tabID}`;
    const note = (logLevel: string, text: string) =>
      pack(event, "core.LogEvent", { args: [text], logLevel });
    trackStore(event);
    if (stoppedRedux.has(key)) {
      return {
        bytes: note(
          "DEBUG",
          "Encountered Redux event after Redux capture was disabled so it is being ignored."
        ),
      };
    }
    const bytes = pack(event);
    if (bytes.length <= longestRedux) {
      return {
        bytes,
        ...(bytes.length >= largeRedux && { redux: "large" as const }),
      };
    }
    stoppedRedux.add(key);
    const kind = event.type === "redux.InitialState" ? "state" : "action";
    return {
      bytes: note(
        "WARN",
        `This Redux ${kind} is over 4 MB, so Redux is no longer recorded. Shrink it with a sanitizer: ${reduxHelp}`
      ),
      redux: "too large" as const,
    };
  };
  const encodeNetwork = (event: RecordedEvent, session: EventSession) => {
    const { data, seqID, time } = event;
    let bytes = pack(event);
    if (!streams.capture("network-body", time, bytes.length)) {
      const help = `Consider sanitizing large network bodies: ${networkHelp}`;
      data.body = shorten(
        data.body,
        `... LogRocket is truncating network body. ${help}`,
        `... LogRocket is truncating to first 1000 characters. ${help}`
      );
      bytes = pack(event);
    }
    const kind = event.type === "network.RequestEvent" ? "request" : "response";
    const { mode, scope } = dedup.config;
    const found =
      mode === "disabled"
        ? undefined
        : dedup.find(kind, arson(data.body), seqID, session);
    if (found?.reference !== undefined) {
      const shorter = pack(event, event.type, {
        ...data,
        bodyReferenceSeqID: found.reference,
      });
      const saved = bytes.length - shorter.length;
      if (saved > 0 && dedup.recordDuplicate(saved)) {
        bytes = shorter;
      }
    }
    return { bytes, ...(found && scope === "tab" && { source: found.source }) };
  };
  const encodeLog = (event: RecordedEvent) => {
    const bytes = pack(event);
    if (streams.capture("console", event.time, bytes.length)) {
      return { bytes };
    }
    const values = arrayOf(event.data.args);
    const args = [
      shorten(
        values.length === 1 ? values[0] : values,
        "... LogRocket is truncating console log",
        "... LogRocket is truncating to first 1000 characters"
      ),
    ];
    return { bytes: pack(event, event.type, { ...event.data, args }) };
  };
  const encodeByType = (event: RecordedEvent, session: EventSession) => {
    switch (event.type) {
      case "core.LogEvent": {
        return encodeLog(event);
      }
      case "network.RequestEvent":
      case "network.ResponseEvent": {
        return encodeNetwork(event, session);
      }
      case "redux.InitialState":
      case "redux.ReduxAction": {
        return encodeRedux(event, session);
      }
      default: {
        return { bytes: pack(event) };
      }
    }
  };
  return {
    dedup,
    encode(event: RecordedEvent, session: EventSession): EncodedEvent {
      const { seqID, sessionID, time, type } = event;
      if (seqID === 0) {
        for (const store of stores.values()) {
          if (store.sessionID === sessionID) {
            delete store.sessionID;
          }
        }
      }
      limitContents(type, event.data, time, streams);
      const encoded = encodeByType(event, session);
      if (encoded.bytes.length <= longestEvent) {
        return { ...encoded, session, type };
      }
      const reason = tooLargeReason(type);
      return {
        bytes: pack(event, "error.Truncated", { reason }),
        session,
        truncated: reason,
        type,
      };
    },
    /** Copy the data of an event before the page can change it. */
    prepare: (event: RecordedEvent, session: EventSession) => {
      const { size, value } = clean({
        ...session,
        event: {
          ...event,
          platformType: webPlatform,
          recordingID: session.recordingID,
          stackTrace: event.stackTrace?.map((entry) => ({ ...entry })),
          type: `lr.${event.type}`,
        },
        type: "ADD_EVENT",
      });
      return { data: itemsOf(member(member(value, "event"), "data")), size };
    },
    streams,
  };
};
export type Encoder = ReturnType<typeof createEncoder>;
