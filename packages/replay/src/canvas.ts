import { toBase64 } from "./compress.js";
import type { Observer } from "./observer.js";
import { wrapMethod } from "./patch.js";
import { IncrementalSource } from "./protocol.js";

/** Part of a canvas, in CSS pixels from its top left corner. */
export interface CanvasRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface CanvasSettings {
  /** Frames captured per second. Defaults to 4. */
  fps?: number;
  type?: string;
  quality?: number;
  /** Shrink larger images to fit this width and height. */
  maxSize?: readonly [number, number];
  /**
   * Record canvases at their size on the page, multiplied by this number from 0.1
   * to 1. The events carry the size to show them at. A canvas that is still
   * transparent is not sent.
   */
  scale?: number;
  /**
   * Paint these parts black, in snapshots too. Return null to skip the picture. The
   * canvas is then recorded at its size on the page, as with a `scale` of 1.
   */
  regions?: (
    canvas: HTMLCanvasElement
  ) => readonly CanvasRegion[] | null | undefined;
  /** Capture a canvas only when the page asks for it. */
  manual?: boolean;
}

/** Keep WebGL pixels readable after a frame is presented. */
export const preserveCanvasPixels = (view: Window & typeof globalThis) =>
  wrapMethod(view.HTMLCanvasElement.prototype, "getContext", (original) => {
    const getContext = function getContext(
      this: HTMLCanvasElement,
      kind: string,
      settings?: WebGLContextAttributes
    ) {
      return original.call(
        this,
        kind,
        kind.includes("webgl")
          ? { ...settings, preserveDrawingBuffer: true }
          : settings
      );
    };
    // SAFETY: The replacement forwards every overload to the original method.
    return getContext as typeof original;
  });

const fit = (
  { width, height }: HTMLCanvasElement,
  [maxWidth, maxHeight]: readonly [number, number]
) => {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return [Math.floor(width * scale), Math.floor(height * scale)] as const;
};
/** Copy a canvas that is too large into a smaller one. */
const shrink = (
  canvas: HTMLCanvasElement,
  maxSize: CanvasSettings["maxSize"]
) => {
  const [width, height] = maxSize
    ? fit(canvas, maxSize)
    : [canvas.width, canvas.height];
  if (width === canvas.width && height === canvas.height) {
    return canvas;
  }
  const copy = canvas.ownerDocument.createElement("canvas");
  copy.width = width;
  copy.height = height;
  copy.getContext("2d")?.drawImage(canvas, 0, 0, width, height);
  return copy;
};

const shownSize = (canvas: HTMLCanvasElement) => ({
  height: canvas.clientHeight || canvas.height,
  width: canvas.clientWidth || canvas.width,
});
const isRegion = ({ height, width, x, y }: CanvasRegion) =>
  [height, width, x, y].every(Number.isFinite);
const isTransparent = (context: CanvasRenderingContext2D) => {
  const { height, width } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  return new Uint32Array(data.buffer).every((pixel) => pixel === 0);
};
/** Copy a canvas without the parts that must stay hidden. */
const redacted = (
  canvas: HTMLCanvasElement,
  regions: CanvasSettings["regions"],
  size: { height: number; width: number }
) => {
  const hidden = regions?.(canvas);
  if (hidden === null || (hidden && !hidden.every(isRegion))) {
    return;
  }
  const shown = shownSize(canvas);
  const copy = canvas.ownerDocument.createElement("canvas");
  copy.width = size.width;
  copy.height = size.height;
  const context = copy.getContext("2d");
  if (!context) {
    return;
  }
  context.drawImage(canvas, 0, 0, copy.width, copy.height);
  const across = copy.width / shown.width;
  const down = copy.height / shown.height;
  for (const { height, width, x, y } of hidden ?? []) {
    if (width > 0 && height > 0) {
      const left = Math.floor(x * across);
      const top = Math.floor(y * down);
      context.fillRect(
        left,
        top,
        Math.ceil((x + width) * across) - left,
        Math.ceil((y + height) * down) - top
      );
    }
  }
  return context;
};
/** Export a canvas for a snapshot, at its own resolution. */
export const canvasPicture = (
  canvas: HTMLCanvasElement,
  { type, quality }: { quality?: number; type?: string } = {},
  regions?: CanvasSettings["regions"]
) => {
  try {
    const source = regions ? redacted(canvas, regions, canvas)?.canvas : canvas;
    return source?.toDataURL(type, quality);
  } catch {
    // Pixels from another origin taint the canvas. A failing rule hides it.
  }
};
/** Copy a canvas as the page shows it. */
const copyShown = (
  canvas: HTMLCanvasElement,
  { regions, scale = 1 }: CanvasSettings,
  isFirst: boolean
) => {
  const shown = shownSize(canvas);
  const context = redacted(canvas, regions, {
    height: Math.max(1, Math.round(shown.height * scale)),
    width: Math.max(1, Math.round(shown.width * scale)),
  });
  return context && !(isFirst && isTransparent(context))
    ? context.canvas
    : undefined;
};
const recordsShown = ({ regions, scale }: CanvasSettings) =>
  scale !== undefined || regions !== undefined;

const encode = async (
  canvas: HTMLCanvasElement,
  settings: CanvasSettings,
  isFirst: boolean
) => {
  const { type = "image/webp", quality = 0.6, maxSize } = settings;
  const source = recordsShown(settings)
    ? copyShown(canvas, settings, isFirst)
    : shrink(canvas, maxSize);
  if (!source) {
    return;
  }
  const { promise, resolve } = Promise.withResolvers<Blob | null>();
  source.toBlob(resolve, type, quality);
  const blob = await promise;
  if (blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { base64: toBase64(bytes), type: blob.type };
  }
};

/** Emit changed canvases as image draws in the rrweb command format. */
export const observeCanvases = (
  find: () => Iterable<HTMLCanvasElement>,
  observer: Observer,
  settings: CanvasSettings
) => {
  const last = new WeakMap<HTMLCanvasElement, string>();
  const busy = new WeakSet<HTMLCanvasElement>();
  let active = true;
  const capture = async (canvas: HTMLCanvasElement) => {
    busy.add(canvas);
    try {
      const image = await encode(canvas, settings, !last.has(canvas));
      const id = observer.mirror.id(canvas);
      if (
        !active ||
        !image ||
        id === -1 ||
        last.get(canvas) === image.base64 ||
        // The page can block the canvas while the browser encodes it.
        observer.privacy.blockedTree(canvas)
      ) {
        return;
      }
      last.set(canvas, image.base64);
      const bitmap = {
        args: [
          {
            data: [{ base64: image.base64, rr_type: "ArrayBuffer" }],
            rr_type: "Blob",
            type: image.type,
          },
        ],
        rr_type: "ImageBitmap",
      };
      const isScaled = recordsShown(settings);
      const { height, width } = isScaled ? shownSize(canvas) : canvas;
      observer.emit({
        commands: [
          { args: [0, 0, width, height], property: "clearRect" },
          {
            args:
              isScaled || settings.maxSize
                ? [bitmap, 0, 0, width, height]
                : [bitmap, 0, 0],
            property: "drawImage",
          },
        ],
        id,
        source: IncrementalSource.CanvasMutation,
        type: 0,
        ...(isScaled && { displayHeight: height, displayWidth: width }),
      });
    } catch {
      // The browser refuses to export pixels from other origins.
    } finally {
      busy.delete(canvas);
    }
  };
  const check = (canvas: HTMLCanvasElement) => {
    if (
      canvas.width &&
      canvas.height &&
      !busy.has(canvas) &&
      observer.mirror.has(canvas) &&
      !observer.privacy.blockedTree(canvas)
    ) {
      capture(canvas);
    }
  };
  const tick = observer.guard(() => {
    for (const canvas of find()) {
      check(canvas);
    }
  });
  const timer = settings.manual
    ? undefined
    : setInterval(tick, 1000 / (settings.fps ?? 4));
  return {
    capture: observer.guard(check),
    stop() {
      active = false;
      clearInterval(timer);
    },
  };
};
