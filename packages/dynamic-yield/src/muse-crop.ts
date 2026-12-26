import { element } from "@ownside/widget/dom";

import {
  cutOut,
  firstBox,
  fitPicture,
  limitsOf,
  moveBox,
  movePicture,
  resizeBox,
  zoomPicture,
} from "./crop-geometry.js";
import type { Box, Corner } from "./crop-geometry.js";
import { onPress } from "./muse-view.js";
import type { MuseView } from "./muse-view.js";

const corners: Corner[] = ["nw", "ne", "sw", "se"];
const zoomStep = 0.1;
const smallestStage = { height: 100, width: 200 };
interface Point {
  x: number;
  y: number;
}
type Grip = Corner | "box" | "new" | "picture";

const place = (node: HTMLElement, { height, left, top, width }: Box) => {
  node.style.width = `${width}px`;
  node.style.height = `${height}px`;
  node.style.transform = `translate(${left}px,${top}px)`;
};
const pointOf = ({ clientX, clientY }: MouseEvent): Point => ({
  x: clientX,
  y: clientY,
});
const middle = (points: Point[]): Point => ({
  x: points.reduce((sum, { x }) => sum + x, 0) / points.length,
  y: points.reduce((sum, { y }) => sum + y, 0) / points.length,
});
const spread = ([first, second]: Point[]) =>
  first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;

/** Let the visitor choose a part of a picture that has loaded. */
const createCropper = (
  source: HTMLImageElement,
  stage: HTMLElement,
  signal: AbortSignal
) => {
  const size = {
    height: Math.max(stage.offsetHeight, smallestStage.height),
    width: Math.max(stage.offsetWidth, smallestStage.width),
  };
  const natural = {
    height: source.naturalHeight,
    width: source.naturalWidth,
  };
  const copy = () => {
    const picture = element("img", { alt: "", draggable: "false" });
    picture.src = source.src;
    return picture;
  };
  const back = copy();
  const front = copy();
  const frame = element(
    "div",
    { class: "dy-muse-crop-box" },
    element("div", { class: "dy-muse-crop-view" }, front),
    ...corners.map((corner) =>
      element("span", {
        class: "dy-muse-crop-corner",
        "data-corner": corner,
      })
    )
  );
  const root = element("div", { class: "dy-muse-crop" }, back, frame);
  root.style.width = `${size.width}px`;
  root.style.height = `${size.height}px`;

  let picture = fitPicture(size, natural);
  let box = firstBox(size, picture);
  let movesPicture = false;
  let grip: Grip | undefined;
  const pointers = new Map<number, Point>();

  const draw = () => {
    place(back, picture);
    place(frame, box);
    place(front, {
      ...picture,
      left: picture.left - box.left,
      top: picture.top - box.top,
    });
  };
  const onStage = ({ x, y }: Point): Point => {
    const { left, top } = root.getBoundingClientRect();
    return { x: x - left, y: y - top };
  };
  const gripAt = (target: EventTarget | null): Grip => {
    const corner = corners.find(
      (name) => target instanceof HTMLElement && target.dataset.corner === name
    );
    if (corner) {
      return corner;
    }
    if (movesPicture) {
      return "picture";
    }
    return target instanceof Node && frame.contains(target) ? "box" : "new";
  };
  const drag = (by: Point, at: Point) => {
    const limits = limitsOf(size, picture);
    if (grip === "new") {
      // The first movement tells which way the new box grows.
      grip = `${by.y < 0 ? "n" : "s"}${by.x < 0 ? "w" : "e"}`;
      const start = { x: at.x - by.x, y: at.y - by.y };
      box = resizeBox(
        moveBox({ height: 0, left: 0, top: 0, width: 0 }, start, limits),
        grip,
        by,
        limits
      );
      box = moveBox(box, { x: 0, y: 0 }, limits);
    } else if (grip === "picture") {
      picture = movePicture(picture, by, box);
    } else if (grip === "box") {
      box = moveBox(box, by, limits);
    } else if (grip) {
      box = resizeBox(box, grip, by, limits);
    }
  };

  root.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button) {
        return;
      }
      event.preventDefault();
      root.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, pointOf(event));
      grip = pointers.size === 1 ? gripAt(event.target) : undefined;
    },
    { signal }
  );
  root.addEventListener(
    "pointermove",
    (event) => {
      const last = pointers.get(event.pointerId);
      if (!last) {
        return;
      }
      const before = [...pointers.values()];
      const now = pointOf(event);
      pointers.set(event.pointerId, now);
      const by = { x: now.x - last.x, y: now.y - last.y };
      if (pointers.size > 1) {
        const after = [...pointers.values()];
        const factor = spread(after) / (spread(before) || 1);
        picture = zoomPicture(picture, factor, onStage(middle(after)), box);
      } else if (by.x || by.y) {
        drag(by, onStage(now));
      }
      draw();
    },
    { signal }
  );
  const release = ({ pointerId }: PointerEvent) => {
    pointers.delete(pointerId);
    grip = undefined;
  };
  root.addEventListener("pointerup", release, { signal });
  root.addEventListener("pointercancel", release, { signal });
  root.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const factor = event.deltaY > 0 ? 1 / (1 + zoomStep) : 1 + zoomStep;
      picture = zoomPicture(picture, factor, onStage(pointOf(event)), box);
      draw();
    },
    { passive: false, signal }
  );
  root.addEventListener(
    "dblclick",
    () => {
      movesPicture = !movesPicture;
      root.classList.toggle("moves-picture", movesPicture);
    },
    { signal }
  );
  draw();
  return {
    /** The chosen part as a JPEG data address. */
    read() {
      const part = cutOut(box, picture, natural);
      const canvas = document.createElement("canvas");
      canvas.width = part.width;
      canvas.height = part.height;
      canvas
        .getContext("2d")
        ?.drawImage(
          source,
          part.left,
          part.top,
          part.width,
          part.height,
          0,
          0,
          part.width,
          part.height
        );
      return canvas.toDataURL("image/jpeg");
    },
    root,
  };
};

interface CropOptions {
  cancel: () => void;
  confirm: (address: string) => void;
  fail: (error: string) => void;
  signal: AbortSignal;
}
/** The screen where a visitor cuts an item out of a picture. */
export const createMuseCrop = (
  { crop, messages }: MuseView,
  { cancel, confirm, fail, signal }: CropOptions
) => {
  let cropper: ReturnType<typeof createCropper> | undefined;
  let end = new AbortController();
  let address = "";

  const stop = () => {
    end.abort();
    cropper?.root.remove();
    cropper = undefined;
    crop.picture.removeAttribute("src");
    crop.picture.style.display = "none";
    if (address) {
      URL.revokeObjectURL(address);
      address = "";
    }
  };
  const show = (isShown: boolean) => {
    crop.root.style.display = isShown ? "block" : "none";
    messages.style.display = isShown ? "none" : "";
  };
  onPress(crop.close, () => {
    stop();
    show(false);
    cancel();
  });
  crop.confirm.addEventListener("click", () => {
    const result = cropper?.read();
    if (result) {
      stop();
      show(false);
      confirm(result);
    }
  });
  signal.addEventListener("abort", stop);

  return {
    /** Show a file of the visitor. */
    async open(file: File) {
      stop();
      end = new AbortController();
      const current = end;
      show(true);
      const { picture, stage } = crop;
      address = URL.createObjectURL(file);
      picture.style.display = "block";
      picture.src = address;
      try {
        await picture.decode();
        if (!current.signal.aborted) {
          const next = createCropper(picture, stage, current.signal);
          cropper = next;
          picture.style.display = "none";
          stage.append(next.root);
        }
      } catch (error) {
        if (!current.signal.aborted) {
          fail(String(error));
        }
      }
    },
  };
};
