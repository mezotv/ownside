import { fieldsOf, isFields, isNumber } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Mirror } from "./mirror.js";
import { EventType, IncrementalSource } from "./protocol.js";
import type { IncrementalData, ReplayEvent } from "./protocol.js";

interface FrameMessage {
  event?: Value;
  type?: Value;
}

/** Pass the events of a recorder inside a frame to the page around it, as rrweb does. */
export const sendToParent = (origins: readonly string[]) => {
  const parentOrigin = window.location.ancestorOrigins?.[0];
  const targets = origins.filter(
    (origin) => !parentOrigin || origin === parentOrigin
  );
  return (event: ReplayEvent, isCheckout = false) => {
    for (const target of targets) {
      window.parent.postMessage(
        { event, isCheckout, origin: window.location.origin, type: "rrweb" },
        target
      );
    }
  };
};

/** Every frame of a tree, also inside its open shadow roots. */
const framesIn = (root: Document | ShadowRoot): HTMLIFrameElement[] => [
  ...root.querySelectorAll("iframe"),
  ...[...root.querySelectorAll("*")].flatMap(({ shadowRoot }) =>
    shadowRoot ? framesIn(shadowRoot) : []
  ),
];

const snapshotRequest = "rrweb-full-snapshot-request";
/** Ask recorders in the frames of this page for a new snapshot, after one of the page. */
export const requestSnapshots = () => {
  for (const { contentWindow } of framesIn(document)) {
    contentWindow?.postMessage({ type: snapshotRequest }, "*");
  }
};
const isAround = (source: MessageEventSource | null) => {
  for (let view: Window = window; view !== view.parent; view = view.parent) {
    if (view.parent === source) {
      return true;
    }
  }
  return false;
};
/** Take a snapshot when the page around this frame asks for one, at most once a second. */
export const answerSnapshotRequests = (snapshot: () => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = Number.NEGATIVE_INFINITY;
  const receive = ({ data, source }: MessageEvent<FrameMessage | null>) => {
    if (data?.type !== snapshotRequest || timer || !isAround(source)) {
      return;
    }
    const wait = Math.min(1000, Math.max(0, last + 1000 - Date.now()));
    timer = setTimeout(() => {
      timer = undefined;
      last = Date.now();
      snapshot();
    }, wait);
  };
  window.addEventListener("message", receive);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("message", receive);
  };
};

const nodeKeys = new Set(["id", "nextId", "parentId", "previousId", "rootId"]);
const rangeKeys = new Set(["end", "start"]);
type Translate = (id: number) => number;

/** Give every node and stylesheet in a frame's event an ID of the outer page. */
export const translateIds = (
  data: Fields,
  node: Translate,
  sheet: Translate
): Fields => {
  const visit = (value: Value, key: string, isRange: boolean): Value => {
    if (isNumber(value) && value > 0) {
      if (nodeKeys.has(key) || (isRange && rangeKeys.has(key))) {
        return node(value);
      }
      return key === "styleId" ? sheet(value) : value;
    }
    if (Array.isArray(value)) {
      return key === "styleIds"
        ? value.map((id) => (isNumber(id) ? sheet(id) : id))
        : value.map((item) => visit(item, "", key === "ranges"));
    }
    // Attribute names belong to the page, so an attribute called "id" is not a node.
    if (isFields(value) && key !== "attributes") {
      return Object.fromEntries(
        Object.entries(value).map(([name, member]) => [
          name,
          visit(member, name, isRange),
        ])
      );
    }
    return value;
  };
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, visit(value, key, false)])
  );
};
const withRoot = (node: Fields, rootId: Value): Fields => ({
  ...node,
  ...(node.type !== 0 && node.rootId === undefined && { rootId }),
  ...(Array.isArray(node.childNodes) && {
    childNodes: node.childNodes.map((child) =>
      withRoot(fieldsOf(child), rootId)
    ),
  }),
});

interface FrameOptions {
  emit: (event: ReplayEvent) => void;
  /** Nothing from a blocked frame is recorded. Pass `isBlocked` of the recording. */
  isBlocked: (node: Node) => boolean;
  mirror: Mirror;
  /** Events from other origins are ignored. Without a list any frame may send. */
  origins?: readonly string[];
}
interface FrameIds {
  nodes: Map<number, number>;
  root?: Value;
  sheets: Map<number, number>;
}

/** Merge the events of recorders in cross-origin frames into this page's recording. */
export const receiveFrames = ({
  emit,
  isBlocked,
  mirror,
  origins,
}: FrameOptions) => {
  const frames = new WeakMap<HTMLIFrameElement, FrameIds>();
  /** Take an ID from the page's sequence without keeping a node for it. */
  const allocate = () => {
    const placeholder = document.createComment("");
    const id = mirror.assign(placeholder);
    mirror.forget(placeholder);
    return id;
  };
  const translator =
    (ids: Map<number, number>, offset: number) => (id: number) => {
      const known = ids.get(id) ?? allocate() + offset;
      ids.set(id, known);
      return known;
    };
  const deliver = (data: Fields, timestamp: number) => {
    // SAFETY: Translation only replaces IDs in the incremental data of another recorder.
    const incremental = data as Fields & IncrementalData;
    emit({ data: incremental, timestamp, type: EventType.IncrementalSnapshot });
  };
  const receive = ({ data, origin, source }: MessageEvent<FrameMessage>) => {
    const message = Object(data) === data ? data : {};
    const event = fieldsOf(message.event);
    const { timestamp, type } = event;
    if (
      message.type !== "rrweb" ||
      (origins && !origins.includes(origin)) ||
      !isNumber(timestamp)
    ) {
      return;
    }
    const isSender = ({ contentWindow }: HTMLIFrameElement) =>
      contentWindow === source;
    const frame =
      [...document.querySelectorAll("iframe")].find(isSender) ??
      framesIn(document).find(isSender);
    if (!frame || !mirror.has(frame) || isBlocked(frame)) {
      return;
    }
    if (type === EventType.FullSnapshot) {
      frames.delete(frame);
    }
    const ids: FrameIds = frames.get(frame) ?? {
      nodes: new Map(),
      sheets: new Map(),
    };
    frames.set(frame, ids);
    const translated = translateIds(
      fieldsOf(event.data),
      translator(ids.nodes, 0),
      translator(ids.sheets, 1_000_000)
    );
    if (type === EventType.FullSnapshot) {
      const node = fieldsOf(translated.node);
      ids.root = node.id;
      deliver(
        {
          adds: [
            {
              nextId: null,
              node: withRoot(node, node.id),
              parentId: mirror.id(frame),
            },
          ],
          attributes: [],
          isAttachIframe: true,
          removes: [],
          source: IncrementalSource.Mutation,
          texts: [],
        },
        timestamp
      );
    } else if (type === EventType.IncrementalSnapshot) {
      if (translated.source !== IncrementalSource.ViewportResize) {
        const { adds } = translated;
        deliver(
          Array.isArray(adds) &&
            translated.source === IncrementalSource.Mutation
            ? {
                ...translated,
                adds: adds.map(fieldsOf).map((added) => ({
                  ...added,
                  node: withRoot(fieldsOf(added.node), ids.root),
                })),
              }
            : translated,
          timestamp
        );
      }
    } else if (type === EventType.Plugin || type === EventType.Custom) {
      // SAFETY: These events carry the payload of the page and no node IDs.
      emit(event as Fields & ReplayEvent);
    }
  };
  window.addEventListener("message", receive);
  return () => window.removeEventListener("message", receive);
};
