import { readAttributes } from "./attributes.js";
import { observeCanvases, preserveCanvasPixels } from "./canvas.js";
import { createControls } from "./controls.js";
import type { InputSettings } from "./controls.js";
import { SheetIds } from "./css.js";
import { observeFonts } from "./fonts.js";
import { Mirror } from "./mirror.js";
import { describeMutations, observeMutations } from "./mutations.js";
import { NodeIds } from "./node-ids.js";
import { createGuard, listen } from "./observer.js";
import type { Observer } from "./observer.js";
import {
  observeMedia,
  observeScroll,
  observeSelection,
  observeViewport,
} from "./page.js";
import { observeInteractions, observeMovement } from "./pointer.js";
import type { PointerSampling } from "./pointer.js";
import { createPrivacy } from "./privacy.js";
import type { PrivacyOptions } from "./privacy.js";
import { EventType, IncrementalSource } from "./protocol.js";
import type {
  IncrementalData,
  Json,
  ReplayEvent,
  UntimedEvent,
} from "./protocol.js";
import { createRoots } from "./roots.js";
import { serializeTree } from "./snapshot.js";
import type { Serializer, SnapshotOptions } from "./snapshot.js";
import { describeAdopted, observeStyles } from "./styles.js";

export interface SamplingOptions extends PointerSampling {
  /** Minimum interval between scroll reports, in ms. */
  scroll?: number;
  /** Minimum interval between seek and volume reports, in ms. */
  media?: number;
  input?: "all" | "last";
}

export interface RecorderPlugin {
  name: string;
  /** Start observing. Call emit for each payload and return a disposer. */
  start: (
    emit: (payload: Json) => void,
    view: Window & typeof globalThis
  ) => (() => void) | undefined;
}

export interface RecordOptions extends PrivacyOptions, SnapshotOptions {
  emit: (event: ReplayEvent, isCheckout: boolean) => void;
  /** Take another full snapshot after this many incremental events. */
  checkoutEveryNth?: number;
  /** Take another full snapshot after this many milliseconds. */
  checkoutEveryNms?: number;
  sampling?: SamplingOptions;
  collectFonts?: boolean;
  /** Start only after the document or all its resources are ready. */
  recordAfter?: "DOMContentLoaded" | "load";
  userTriggeredOnInput?: boolean;
  plugins?: RecorderPlugin[];
  /** Observe same-origin frames. Defaults to true. */
  recordFrames?: boolean;
  /** See each batch of DOM changes first. Return false to leave it out. */
  onMutation?: (records: MutationRecord[]) => boolean | undefined;
  /**
   * Deliver pending DOM changes ahead of every other event. Defaults to true.
   * Set to false for the event order of rrweb, which waits for the browser.
   */
  changesFirst?: boolean;
  onError?: (error: Error) => void;
}

const userSources = new Set<number>([
  IncrementalSource.MouseInteraction,
  IncrementalSource.MouseMove,
  IncrementalSource.TouchMove,
  IncrementalSource.Scroll,
  IncrementalSource.Input,
]);

/** rrweb numbers nodes across all recordings of a page. */
const pageIds = new NodeIds();

class Recorder {
  readonly mirror: Mirror;
  readonly #options: RecordOptions;
  readonly #sheets = new SheetIds();
  readonly #observer: Observer;
  readonly #serializer: Serializer;
  readonly #roots: ReturnType<typeof createRoots>;
  readonly #mutations: ReturnType<typeof observeMutations>;
  readonly #controls: ReturnType<typeof createControls>;
  readonly #stops: (() => void)[] = [];
  #canvasWatch: ReturnType<typeof observeCanvases> | undefined;
  #held: MutationRecord[] = [];
  #state: "waiting" | "active" | "frozen" | "stopped" = "waiting";
  #sinceSnapshot = 0;
  #snapshotAt = 0;
  #isJoined = false;

  constructor(options: RecordOptions) {
    this.#options = options;
    this.mirror = new Mirror(options.layout ? pageIds : new NodeIds());
    const privacy = createPrivacy(options);
    this.#observer = {
      emit: (data) => this.#incremental(data),
      guard: createGuard(options.onError),
      listen,
      mirror: this.mirror,
      privacy,
    };
    this.#serializer = {
      mirror: this.mirror,
      onElement: (element) => {
        if (options.recordFrames !== false || element.localName !== "iframe") {
          this.#roots.discover(element);
        }
      },
      options,
      privacy,
    };
    const inputs: InputSettings = {
      userTriggered: options.userTriggeredOnInput ?? false,
    };
    if (options.sampling?.input) {
      inputs.sampling = options.sampling.input;
    }
    this.#controls = createControls(this.#observer, inputs);
    this.#mutations = observeMutations(
      this.#observer.guard((records) => this.#mutate(this.#allowed(records)))
    );
    this.#roots = createRoots(this.#observer, {
      onDocument: (page, view) => this.#observeDocument(page, view),
      onFrame: (frame, inner) => this.#attachFrame(frame, inner),
      onShadow: (root) => this.#observeShadow(root),
      onStylesheet: (link) => this.#updateStylesheet(link),
    });
  }

  get active() {
    return this.#state === "active" || this.#state === "frozen";
  }

  start() {
    const { recordAfter } = this.#options;
    const ready =
      document.readyState === "complete" ||
      (recordAfter !== "load" && document.readyState === "interactive") ||
      !recordAfter;
    if (ready) {
      this.#begin();
      return;
    }
    const waits = [
      ["DOMContentLoaded", EventType.DomContentLoaded, document],
      ["load", EventType.Load, window],
    ] as const;
    for (const [name, type, target] of waits) {
      const run = this.#observer.guard(() => {
        this.#deliver({ data: {}, type });
        if (recordAfter === name) {
          this.#begin();
        }
      });
      target.addEventListener(name, run, { once: true });
      this.#stops.push(() => target.removeEventListener(name, run));
    }
  }

  #begin() {
    if (this.#state !== "waiting") {
      return;
    }
    this.#state = "active";
    this.snapshot(false);
    this.#roots.addDocument(document);
    this.#stops.push(observeViewport(window, this.#observer));
    const { canvas, plugins, recordCanvas } = this.#options;
    if (recordCanvas) {
      const watch = observeCanvases(
        () => this.#canvases(),
        this.#observer,
        canvas ?? {}
      );
      this.#canvasWatch = watch;
      this.#stops.push(watch.stop);
    }
    for (const plugin of plugins ?? []) {
      const stop = plugin.start(
        (payload) => this.plugin(plugin.name, payload),
        window
      );
      if (stop) {
        this.#stops.push(stop);
      }
    }
  }

  #allRoots() {
    return [...this.#roots.documents(), ...this.#roots.shadows()];
  }

  *#canvases() {
    for (const root of this.#allRoots()) {
      yield* root.querySelectorAll("canvas");
    }
  }

  #observeDocument(page: Document, view: Window & typeof globalThis) {
    const { collectFonts, recordCanvas, sampling = {} } = this.#options;
    const observer = this.#observer;
    this.#mutations.observe(page);
    const stops = [
      observeMovement(page, observer, sampling),
      observeInteractions(page, observer, sampling),
      observeScroll(page, observer, sampling.scroll),
      observeMedia(page, observer, sampling.media),
      observeSelection(page, observer),
      observeStyles(view, observer, this.#sheets, () => this.#allRoots()),
      this.#controls.observe(page),
      this.#controls.patch(view),
    ];
    if (collectFonts) {
      stops.push(observeFonts(view, observer));
    }
    if (recordCanvas) {
      stops.push(preserveCanvasPixels(view));
    }
    return stops;
  }

  #observeShadow(root: ShadowRoot) {
    const { sampling = {} } = this.#options;
    this.#mutations.observe(root);
    return [
      observeScroll(root, this.#observer, sampling.scroll),
      observeMedia(root, this.#observer, sampling.media),
      this.#controls.observe(root),
    ];
  }

  #attachFrame(frame: HTMLIFrameElement, inner: Document) {
    const { privacy } = this.#observer;
    if (!this.active || !this.mirror.has(frame) || privacy.blockedTree(frame)) {
      return;
    }
    const masked = privacy.maskedTextTree(frame);
    const node = serializeTree(inner, masked, this.#serializer);
    if (node) {
      this.#together(() => {
        this.#incremental({
          adds: [{ nextId: null, node, parentId: this.mirror.id(frame) }],
          attributes: [],
          isAttachIframe: true,
          removes: [],
          source: IncrementalSource.Mutation,
          texts: [],
        });
        this.#adopt(inner);
        for (const root of this.#roots.shadows()) {
          if (root.host.ownerDocument === inner) {
            this.#adopt(root);
          }
        }
      });
    }
  }

  #updateStylesheet(link: HTMLLinkElement) {
    const { privacy } = this.#observer;
    const id = this.mirror.id(link);
    if (id === -1 || privacy.blockedTree(link)) {
      return;
    }
    const attributes = readAttributes(link, privacy, this.#options);
    if (attributes._cssText) {
      this.#incremental({
        adds: [],
        attributes: [{ attributes, id }],
        removes: [],
        source: IncrementalSource.Mutation,
        texts: [],
      });
    }
  }

  #adopt(root: Document | ShadowRoot) {
    if (root.adoptedStyleSheets?.length) {
      const data = describeAdopted(root, this.#observer, this.#sheets);
      if (data) {
        this.#incremental(data);
      }
    }
  }

  #allowed(records: MutationRecord[]) {
    const { onMutation } = this.#options;
    return records.length && onMutation?.(records) === false ? [] : records;
  }

  #mutate(records: MutationRecord[]) {
    if (this.#state === "frozen") {
      this.#held.push(...records);
      return;
    }
    if (this.#state !== "active" || !records.length) {
      return;
    }
    const known = new Set(this.#roots.shadows());
    const data = describeMutations(records, this.#serializer, (node) =>
      this.#roots.release(node)
    );
    if (data) {
      this.#send(data);
      for (const root of this.#roots.shadows()) {
        if (!known.has(root)) {
          this.#adopt(root);
        }
      }
    }
  }

  /** Deliver pending DOM changes first so ids in later events exist. */
  flush() {
    const held = this.#held;
    this.#held = [];
    if (this.#state === "frozen") {
      this.#state = "active";
    }
    this.#mutate([...held, ...this.#allowed(this.#mutations.take())]);
  }

  flushInputs() {
    if (this.active) {
      this.#controls.flush();
    }
  }

  #incremental(data: IncrementalData) {
    if (!this.active) {
      return;
    }
    if (
      this.#state === "active"
        ? this.#options.changesFirst !== false
        : userSources.has(data.source)
    ) {
      // A checkout in between would copy what this event is about to describe.
      this.#together(() => this.flush());
    }
    this.#send(data);
  }

  #send(data: IncrementalData) {
    this.#deliver({ data, type: EventType.IncrementalSnapshot });
    const { checkoutEveryNms, checkoutEveryNth } = this.#options;
    this.#sinceSnapshot += 1;
    const full =
      (checkoutEveryNth !== undefined &&
        this.#sinceSnapshot >= checkoutEveryNth) ||
      (checkoutEveryNms !== undefined &&
        Date.now() - this.#snapshotAt > checkoutEveryNms);
    if (full && !this.#isJoined && this.#state !== "frozen") {
      this.snapshot(true);
    }
  }

  /**
   * Emit events without a checkout between them. Frame documents and adopted styles
   * have to follow the snapshot that contains their owner.
   */
  #together(run: () => void) {
    const isInside = this.#isJoined;
    this.#isJoined = true;
    try {
      run();
    } finally {
      this.#isJoined = isInside;
    }
  }

  #deliver(event: UntimedEvent, isCheckout = false) {
    if (this.#state !== "stopped") {
      this.#options.emit({ ...event, timestamp: Date.now() }, isCheckout);
    }
  }

  /** Emit a meta event and a complete copy of the current page. */
  snapshot(isCheckout = true) {
    if (this.active) {
      this.#together(() => this.#copyPage(isCheckout));
    }
  }

  #copyPage(isCheckout: boolean) {
    // The new snapshot already contains every pending change.
    const pending = [...this.#held, ...this.#mutations.take()];
    this.#held = [];
    this.#state = "active";
    for (const { removedNodes } of pending) {
      for (const node of removedNodes) {
        if (!node.isConnected) {
          this.#roots.release(node);
        }
      }
    }
    this.#sheets.reset();
    this.#sinceSnapshot = 0;
    this.#snapshotAt = Date.now();
    this.#deliver(
      {
        data: {
          height: window.innerHeight,
          href: window.location.href,
          width: window.innerWidth,
        },
        type: EventType.Meta,
      },
      isCheckout
    );
    this.mirror.clear();
    const { privacy } = this.#observer;
    const masked = privacy.maskedTextTree(document);
    const node = serializeTree(document, masked, this.#serializer);
    if (!node) {
      return;
    }
    const initialOffset = { left: window.scrollX, top: window.scrollY };
    this.#deliver(
      { data: { initialOffset, node }, type: EventType.FullSnapshot },
      isCheckout
    );
    this.#adopt(document);
    for (const root of this.#roots.shadows()) {
      this.#adopt(root);
    }
    // Frames attached earlier will not load again, so repeat their contents.
    const pages = [...this.#roots.documents()];
    for (const page of pages) {
      const frame = page.defaultView?.frameElement;
      if (page !== document && frame?.isConnected) {
        // SAFETY: Only iframe elements register nested documents.
        this.#attachFrame(frame as HTMLIFrameElement, page);
      }
    }
  }

  isBlocked(node: Node) {
    return this.#observer.privacy.blockedTree(node);
  }

  custom(tag: string, payload: Json) {
    if (this.active) {
      this.#deliver({ data: { payload, tag }, type: EventType.Custom });
    }
  }

  captureCanvas(canvas: HTMLCanvasElement) {
    this.#canvasWatch?.capture(canvas);
  }

  plugin(plugin: string, payload: Json) {
    if (this.active) {
      this.#deliver({ data: { payload, plugin }, type: EventType.Plugin });
    }
  }

  /** Hold DOM changes until the visitor next interacts with the page. */
  freeze() {
    if (this.#state === "active") {
      this.flush();
      this.#state = "frozen";
    }
  }

  stop() {
    if (this.#state === "stopped") {
      return;
    }
    if (this.active) {
      this.#observer.guard(() => this.flush())();
    }
    this.#state = "stopped";
    this.#mutations.stop();
    this.#roots.stop();
    for (const stop of this.#stops.splice(0)) {
      stop();
    }
    this.#held = [];
    this.mirror.clear();
  }
}

/** Record this page and its same-origin frames as rrweb v2 events. */
export const record = (options: RecordOptions) => {
  const recorder = new Recorder(options);
  recorder.start();
  return {
    /** Capture one canvas now. Needs recordCanvas. */
    captureCanvas: (canvas: HTMLCanvasElement) =>
      recorder.captureCanvas(canvas),
    /** Add an application event to the recording. */
    custom: (tag: string, payload: Json) => recorder.custom(tag, payload),
    /** Deliver pending DOM changes now. */
    flush: () => recorder.flush(),
    /** Deliver text that the visitor is still typing, which `input: "last"` holds back. */
    flushInputs: () => recorder.flushInputs(),
    /** Hold DOM changes until the next interaction. */
    freeze: () => recorder.freeze(),
    /** Whether a blocking rule covers the node or anything around it. */
    isBlocked: (node: Node) => recorder.isBlocked(node),
    /** Look up node ids and live nodes. */
    mirror: recorder.mirror,
    /** Add a plugin event to the recording. */
    plugin: (name: string, payload: Json) => recorder.plugin(name, payload),
    /** Take a full snapshot now. */
    snapshot: (isCheckout = true) => recorder.snapshot(isCheckout),
    /** Stop recording and restore every patched browser method. */
    stop: () => recorder.stop(),
  };
};
export type Recording = ReturnType<typeof record>;
