import type { Assets } from "./assets.js";
import { createCacheable } from "./cacheable.js";
import type { CustomStates } from "./custom-states.js";
import type { DeadClicks } from "./dead-clicks.js";
import { createFieldPrivacy } from "./field-privacy.js";
import type { FrameNode, Frames } from "./frames.js";
import { observeHovers } from "./hovers.js";
import { createImageBudget } from "./image-budget.js";
import { createInputs } from "./inputs.js";
import type { Items } from "./items.js";
import { createMirror } from "./mirror.js";
import { observeNavigation } from "./navigation.js";
import { nested } from "./nested.js";
import type { Settings } from "./options.js";
import { createDialogs, createPopovers } from "./overlays.js";
import { observePointer } from "./pointer.js";
import { createScroll } from "./scroll.js";
import type { ScrollPosition } from "./scroll.js";
import { createSheetIds } from "./sheets.js";
import type { Sink } from "./sink.js";
import { createStyles } from "./styles.js";
import {
  createIntegrations,
  observeTitle,
  observeViewport,
} from "./surroundings.js";
import { baseAddress, recordTree } from "./tree.js";

interface PageOptions {
  assets: Assets;
  /** Cookies with which the server can fetch protected assets. */
  cookies: Items;
  deadClicks: DeadClicks;
  frames: Pick<Frames, "offer" | "register" | "unregister">;
  isSandboxed: boolean;
  onClick: () => void;
  onRedacted: (nodeID: number, value: string) => void;
  onScroll: (position: ScrollPosition) => void;
  oncePerSession: (key: string, work: () => void) => void;
  settings: Settings;
  signal: AbortSignal;
  sink: Sink;
  states: CustomStates | undefined;
  svgInterval: () => number;
  waitingBytes: () => number;
}

/** Record one page: its address, its document and what the visitor does in it. */
export const createPage = ({
  assets,
  cookies,
  deadClicks,
  frames,
  isSandboxed,
  onClick,
  onRedacted,
  onScroll,
  oncePerSession,
  settings,
  signal,
  sink,
  states,
  svgInterval,
  waitingBytes,
}: PageOptions) => {
  const mirror = createMirror();
  const sheets = createSheetIds();
  const images = createImageBudget(
    waitingBytes,
    settings.maxWallBytes,
    (message) => sink.log("warn", message)
  );
  let registration: AbortController | undefined;
  let recording: AbortController | undefined;
  let hovers: AbortController | undefined;
  let known = new Map<number, FrameNode>();
  let isLoadObserved = false;
  let noteScroll: ((node: Node) => void) | undefined;

  const frameNode = (element: HTMLIFrameElement) => {
    const id = mirror.idOf(element);
    if (id === undefined) {
      return;
    }
    const frame = known.get(id) ?? { element, id, isLinked: false };
    known.set(id, frame);
    return frame;
  };
  const listFrames = () =>
    [...known.values()].filter(
      ({ element, id }) => mirror.idOf(element) === id
    );
  const recordDocument = (parent: AbortSignal, isSnapshot: boolean) => {
    recording?.abort();
    recording = nested(parent);
    const life = recording.signal;
    const cacheable = createCacheable(sink, baseAddress(settings.dom.baseHref));
    const shared = { mirror, signal: life, sink };
    const styles = createStyles({ ...shared, cookies, images, sheets });
    const inputs = createInputs({
      ...shared,
      fields: createFieldPrivacy(settings.dom.recordInputs),
      onRedacted,
    });
    const scroll = createScroll({ ...shared, onScroll });
    noteScroll = scroll.note;
    const dialogs = createDialogs(shared);
    const popovers = createPopovers(shared);
    if (settings.dom.isEnabled === false) {
      assets.setRecording(false);
    } else {
      recordTree({
        ...shared,
        assets,
        cacheable,
        cookies,
        images,
        isSnapshot,
        onAdded(node) {
          popovers.find(node);
          dialogs.find(node);
        },
        onFrame(element) {
          const frame = frameNode(element);
          if (frame) {
            frames.offer(frame);
          }
        },
        onShadow(root) {
          inputs.follow(root);
          scroll.follow(root);
          popovers.follow(root);
          dialogs.follow(root);
        },
        onSyntheticShadow: scroll.follow,
        settings,
        sheets,
        states,
        styles,
        svgInterval,
        waitingBytes,
      });
    }
    inputs.start();
    scroll.start();
    dialogs.start();
    popovers.start();
    observeViewport(sink, life);
    observePointer({ ...shared, deadClicks, onClick });
    hovers = nested(life);
    observeHovers(sink, hovers.signal);
    styles.start();
    life.addEventListener("abort", () => cacheable.flush(), { once: true });
  };

  for (const type of ["copy", "afterprint"]) {
    window.addEventListener(type, () => deadClicks.reset(), {
      capture: true,
      signal,
    });
  }
  return {
    mirror,
    /** Record where an element is scrolled to, when its own events do not bubble. */
    recordScroll: (node: Node) => noteScroll?.(node),
    /** Describe the whole page again for a new session. */
    register() {
      registration?.abort();
      registration = nested(signal);
      const life = registration.signal;
      mirror.clear();
      sheets.reset();
      known = new Map();
      observeNavigation({ isSandboxed, oncePerSession, signal: life, sink });
      if (!isLoadObserved) {
        isLoadObserved = true;
        assets.observe();
      }
      recordDocument(life, false);
      createIntegrations(sink).start(life);
      observeTitle(sink, life);
      frames.register({ frames: listFrames });
    },
    /** Take a new full snapshot, which keeps the IDs of known nodes. */
    snapshot() {
      if (registration && !registration.signal.aborted) {
        recordDocument(registration.signal, true);
      }
    },
    stop() {
      frames.unregister();
      registration?.abort();
      registration = undefined;
    },
    stopHovers() {
      hovers?.abort();
    },
  };
};
export type Page = ReturnType<typeof createPage>;
