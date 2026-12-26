import type { Observer } from "./observer.js";
import { wrapMethod } from "./patch.js";
import { IncrementalSource } from "./protocol.js";
import type { FontData } from "./protocol.js";

/** Report fonts created and registered through the CSS Font Loading API. */
export const observeFonts = (
  view: Window & typeof globalThis,
  observer: Observer
) => {
  const created = new WeakMap<FontFace, FontData>();
  const NativeFontFace = view.FontFace;
  class RecordedFontFace extends NativeFontFace {
    constructor(
      family: string,
      source: string | BufferSource,
      descriptors?: FontFaceDescriptors
    ) {
      super(family, source, descriptors);
      const text = source === String(source);
      const data: FontData = {
        buffer: !text,
        family,
        fontSource: "",
        source: IncrementalSource.Font,
      };
      if (source instanceof view.ArrayBuffer) {
        data.fontSource = JSON.stringify([...new Uint8Array(source)]);
      } else if (view.ArrayBuffer.isView(source)) {
        const { buffer, byteLength, byteOffset } = source;
        data.fontSource = JSON.stringify([
          ...new Uint8Array(buffer, byteOffset, byteLength),
        ]);
      } else {
        data.fontSource = String(source);
      }
      if (descriptors) {
        data.descriptors = { ...descriptors };
      }
      created.set(this, data);
    }
  }
  view.FontFace = RecordedFontFace;
  const report = observer.guard((font: FontFace) => {
    const data = created.get(font);
    if (data) {
      observer.emit(data);
    }
  });
  const restore = wrapMethod(
    view.FontFaceSet.prototype,
    "add",
    (original) =>
      function add(this: FontFaceSet, font) {
        const result = original.call(this, font);
        report(font);
        return result;
      }
  );
  return () => {
    restore();
    if (view.FontFace === RecordedFontFace) {
      view.FontFace = NativeFontFace;
    }
  };
};
