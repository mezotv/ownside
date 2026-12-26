import { drawForm } from "./picture-copy.js";
import { refusalOf, valueControls } from "./picture-refusals.js";

const outputWidth = 560;
const outputHeight = 640;
const quality = 0.9;
const jpeg = "data:image/jpeg;base64,";
/** How far around a field its background color is measured. */
const ring = 3;
const tolerance = 0.5;

export class DrawError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = "DrawError";
    this.reason = reason;
  }
}
interface Edge {
  color: string;
  width: number;
}
interface Box {
  background: string;
  edges: { bottom: Edge; left: Edge; right: Edge; top: Edge };
  height: number;
  left: number;
  radii: number[];
  top: number;
  width: number;
}
interface Layout {
  boxes: Box[];
  height: number;
  width: number;
}
const pixels = (text: string) => Number(text.replace("px", "")) || 0;
const isClear = (color: string) =>
  color === "transparent" || /^rgba\(.*,\s*0(?:\.0*)?\)$/u.test(color);

const boxOf = (element: Element, origin: DOMRect): Box => {
  const { height, left, top, width } = element.getBoundingClientRect();
  const styles = getComputedStyle(element);
  const corner = (text: string) => (text.endsWith("px") ? pixels(text) : 0);
  return {
    background: styles.backgroundColor,
    edges: {
      bottom: {
        color: styles.borderBottomColor,
        width: pixels(styles.borderBottomWidth),
      },
      left: {
        color: styles.borderLeftColor,
        width: pixels(styles.borderLeftWidth),
      },
      right: {
        color: styles.borderRightColor,
        width: pixels(styles.borderRightWidth),
      },
      top: {
        color: styles.borderTopColor,
        width: pixels(styles.borderTopWidth),
      },
    },
    height,
    left: left - origin.left,
    radii: [
      styles.borderTopLeftRadius,
      styles.borderTopRightRadius,
      styles.borderBottomRightRadius,
      styles.borderBottomLeftRadius,
    ].map(corner),
    top: top - origin.top,
    width,
  };
};
const measure = (form: HTMLFormElement): Layout => {
  const origin = form.getBoundingClientRect();
  return {
    boxes: valueControls(form).map((control) => boxOf(control, origin)),
    height: origin.height,
    width: origin.width,
  };
};
const isNear = (left: number, right: number) =>
  Math.abs(left - right) <= tolerance;
const isSameLayout = (left: Layout, right: Layout) =>
  isNear(left.width, right.width) &&
  isNear(left.height, right.height) &&
  left.boxes.length === right.boxes.length &&
  left.boxes.every((box, index) => {
    const other = right.boxes[index];
    return (
      other !== undefined &&
      isNear(box.left, other.left) &&
      isNear(box.top, other.top) &&
      isNear(box.width, other.width) &&
      isNear(box.height, other.height)
    );
  });

/** The average color just outside a field. */
const colorAround = (
  { data, height, width }: ImageData,
  box: { height: number; left: number; top: number; width: number }
) => {
  const left = Math.floor(box.left);
  const top = Math.floor(box.top);
  const right = Math.ceil(box.left + box.width);
  const bottom = Math.ceil(box.top + box.height);
  const sums = [0, 0, 0];
  let count = 0;
  const lastRow = Math.min(height, bottom + ring);
  const lastColumn = Math.min(width, right + ring);
  for (let row = Math.max(0, top - ring); row < lastRow; row += 1) {
    for (
      let column = Math.max(0, left - ring);
      column < lastColumn;
      column += 1
    ) {
      const isInside =
        column >= left && column < right && row >= top && row < bottom;
      if (!isInside) {
        const start = (row * width + column) * 4;
        for (const channel of [0, 1, 2]) {
          sums[channel] = (sums[channel] ?? 0) + (data[start + channel] ?? 0);
        }
        count += 1;
      }
    }
  }
  return count === 0
    ? "#ffffff"
    : `rgb(${sums.map((sum) => Math.round(sum / count)).join(",")})`;
};
/** Paint empty boxes over the fields, so that no value can be read. */
const coverFields = (
  context: CanvasRenderingContext2D,
  { boxes, width }: Layout,
  drawnHeight: number
) => {
  const { canvas } = context;
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const across = canvas.width / width;
  const down = canvas.height / drawnHeight;
  const covered = boxes.filter(({ top }) => top < drawnHeight);
  for (const { background, edges, radii, ...box } of covered) {
    const area = {
      height: box.height * down,
      left: box.left * across,
      top: box.top * down,
      width: box.width * across,
    };
    const { height, left, top, width: length } = area;
    context.fillStyle = colorAround(image, area);
    context.fillRect(left - 1, top - 1, length + 2, height + 2);
    context.save();
    context.beginPath();
    context.roundRect(
      left,
      top,
      length,
      height,
      radii.map((radius) => Math.min(radius * across, length / 2, height / 2))
    );
    if (!isClear(background)) {
      context.fillStyle = background;
      context.fill();
    }
    context.clip();
    const lines: [Edge, number, number, number, number][] = [
      [edges.top, left, top, length, edges.top.width * across],
      [
        edges.bottom,
        left,
        top + height - edges.bottom.width * across,
        length,
        edges.bottom.width * across,
      ],
      [edges.left, left, top, edges.left.width * across, height],
      [
        edges.right,
        left + length - edges.right.width * across,
        top,
        edges.right.width * across,
        height,
      ],
    ];
    for (const [edge, ...line] of lines) {
      if (edge.width > 0 && !isClear(edge.color)) {
        context.fillStyle = edge.color;
        context.fillRect(...line);
      }
    }
    context.restore();
  }
  return covered.length;
};

/** Reduce the drawing to the size that Default stores. */
const encode = (canvas: HTMLCanvasElement) => {
  const scale = Math.min(1, outputWidth / canvas.width);
  const height = Math.round(canvas.height * scale);
  const output = document.createElement("canvas");
  output.width = Math.round(canvas.width * scale);
  output.height = Math.min(height, outputHeight);
  const context = output.getContext("2d");
  if (!context) {
    throw new DrawError("unsupported_canvas");
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, output.width, height);
  return output.toDataURL("image/jpeg", quality);
};

/** Some browsers return wrong pixels to make devices harder to recognize. */
export const canReadBack = () => {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    const context = canvas.getContext("2d");
    if (!context) {
      return false;
    }
    context.fillStyle = "#112233";
    context.fillRect(0, 0, 2, 2);
    const expected = [17, 34, 51, 255];
    return [...context.getImageData(0, 0, 2, 2).data].every(
      (value, index) => Math.abs(value - (expected[index % 4] ?? 0)) <= 1
    );
  } catch {
    return false;
  }
};
const watchChanges = (form: HTMLFormElement) => {
  let isChanged = false;
  const observer = new MutationObserver(() => {
    isChanged = true;
  });
  observer.observe(form, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  return () => {
    isChanged ||= observer.takeRecords().length > 0;
    observer.disconnect();
    return isChanged;
  };
};

export interface FormPicture {
  bytes: number;
  imageDataUrl: string;
  masked: number;
}
/** Take a picture of an empty form with its fields covered. */
export const pictureOf = async (
  form: HTMLFormElement,
  isTouched: () => boolean
): Promise<FormPicture> => {
  const layout = measure(form);
  const { height, width } = layout;
  const ratio = Math.min(2, Math.max(1, outputWidth / width));
  const drawnHeight = Math.min(
    height,
    Math.ceil(outputHeight / Math.min(ratio, outputWidth / width))
  );
  const ownHeight = getComputedStyle(form).height;
  const isCut = drawnHeight < height && ownHeight.endsWith("px");
  const finalHeight = isCut ? drawnHeight : height;
  const finish = watchChanges(form);
  let drawn: Awaited<ReturnType<typeof drawForm>>;
  let isChanged = false;
  try {
    drawn = await drawForm(form, {
      height: finalHeight,
      ownHeight: isCut ? ownHeight : undefined,
      ratio,
      width,
    });
  } finally {
    isChanged = finish();
  }
  if (
    isChanged ||
    refusalOf(form, isTouched()) ||
    !isSameLayout(layout, measure(form))
  ) {
    throw new DrawError("layout_changed");
  }
  if (!drawn) {
    throw new DrawError("unsupported_canvas");
  }
  const masked = coverFields(drawn.context, layout, finalHeight);
  const imageDataUrl = encode(drawn.canvas);
  if (!imageDataUrl.startsWith(jpeg)) {
    throw new DrawError("unsupported_canvas");
  }
  return {
    bytes: atob(imageDataUrl.slice(jpeg.length)).length,
    imageDataUrl,
    masked,
  };
};
/** Name a failure as Default's reports do. */
export const failureName = (error: DOMException | DrawError | Error) => {
  if (error instanceof DrawError) {
    return error.reason;
  }
  return error.name === "SecurityError" ? "tainted_canvas" : "render_failed";
};
