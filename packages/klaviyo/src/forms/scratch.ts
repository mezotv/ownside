import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isText, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { safeMedia } from "@ownside/widget/urls";

import type { BlockContext } from "./context.js";
import type { Block } from "./data.js";
import { paintRich, renderRich } from "./rich.js";
import { paint, size } from "./theme.js";

const brush = 20;
const sampling = 8;
const erased = 16;
const clickSlack = 6;
const smallest = 8;
const inset = 32;
const pause = 1600;
const fade = 320;

/** Actions that wait until the visitor read the offer. The others start at once. */
const patient = new Set([
  "CLOSE_FORM",
  "SKIP_TO_SUCCESS",
  "SMS_PROMOTIONAL_OPT_IN",
  "SUBMIT_BACK_IN_STOCK",
  "SUBMIT_OPT_IN_CODE",
  "SUBMIT_TO_LIST_AND_CLOSE_FORM",
  "SUBMIT_TO_LIST_AND_TRANSITION_VIEW",
  "TRANSITION_VIEW",
]);
/** Actions that need good answers, so the card stays closed without them. */
const strict = new Set([
  "SMS_PROMOTIONAL_OPT_IN",
  "SUBMIT_BACK_IN_STOCK",
  "SUBMIT_OPT_IN_CODE",
  "SUBMIT_TO_LIST_AND_CLOSE_FORM",
  "SUBMIT_TO_LIST_AND_REDIRECT_TO_URL",
  "SUBMIT_TO_LIST_AND_TRANSITION_VIEW",
]);

interface Point {
  left: number;
  top: number;
}
const numberIn = (value: Fields["key"], fallback: number) => {
  const number = Number(isText(value) ? value.replace(/px$/u, "") : value);
  return value !== undefined && Number.isFinite(number) ? number : fallback;
};
const distance = (one: Point, two: Point) =>
  Math.hypot(one.left - two.left, one.top - two.top);

const writePrompt = (
  pen: CanvasRenderingContext2D,
  prompt: string,
  text: Fields,
  { height, width }: { height: number; width: number }
) => {
  let length = numberIn(text.fontSize, 20);
  const style = text.fontStyle === "italic" ? "italic" : "normal";
  const select = () => {
    pen.font = `${style} ${text.fontWeight ?? 700} ${length}px ${textOf(text.fontFamily) || "sans-serif"}`;
  };
  select();
  while (length > smallest && pen.measureText(prompt).width > width - inset) {
    length -= 1;
    select();
  }
  pen.fillStyle = textOf(text.color) || "rgba(255,255,255,0.85)";
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(prompt, width / 2, height / 2);
};

/** Draw fine slanted lines, so that the cover looks like brushed metal. */
const brushMetal = (
  pen: CanvasRenderingContext2D,
  { height, width }: { height: number; width: number }
) => {
  const slant = height * 0.6;
  let position = 0;
  for (let index = 0; position < width + slant; index += 1) {
    // A fixed wave instead of chance keeps the cover the same at every size.
    const wave = Math.abs(Math.sin(index * 12.9));
    const strength = 0.03 + wave * 0.08;
    pen.strokeStyle =
      index % 2 === 0
        ? `rgba(255,255,255,${strength})`
        : `rgba(0,0,0,${strength * 0.8})`;
    pen.lineWidth = 0.5 + Math.abs(Math.cos(index * 7.3)) * 1.6;
    pen.beginPath();
    pen.moveTo(position, 0);
    pen.lineTo(position - slant, height);
    pen.stroke();
    position += 2.5 + wave * 5.5;
  }
};

/** Load the picture of the cover. Without permission to read it, the color stays. */
const loadPicture = async (address: string | undefined) => {
  const url = address && safeMedia(address);
  if (!url) {
    return;
  }
  const picture = new Image();
  picture.crossOrigin = "anonymous";
  picture.src = url;
  try {
    await picture.decode();
    return picture;
  } catch {
    // The color of the cover is enough.
  }
};

/** The layer that a finger or the mouse rubs away. */
const createCover = (
  canvas: HTMLCanvasElement,
  { data, styling }: Block,
  signal: AbortSignal
) => {
  const pen = canvas.getContext("2d");
  const text = fieldsOf(styling.promptTextStyles);
  let isTouched = false;
  const draw = (picture?: HTMLImageElement) => {
    const { height, width } = canvas;
    if (!pen || width === 0) {
      return;
    }
    pen.globalCompositeOperation = "source-over";
    pen.fillStyle = "rgba(201,166,70,1)";
    pen.fillStyle = textOf(styling.coverColor) || "rgba(201,166,70,1)";
    pen.fillRect(0, 0, width, height);
    brushMetal(pen, canvas);
    if (picture) {
      const scale = Math.max(
        width / picture.naturalWidth,
        height / picture.naturalHeight
      );
      const wide = picture.naturalWidth * scale;
      const high = picture.naturalHeight * scale;
      pen.drawImage(
        picture,
        (width - wide) / 2,
        (height - high) / 2,
        wide,
        high
      );
    }
    writePrompt(pen, textOf(data.promptText) ?? "", text, canvas);
  };
  const load = async () => {
    const picture = await loadPicture(
      textOf(fieldsOf(styling.backgroundImage).url)
    );
    if (picture && !isTouched && !signal.aborted) {
      draw(picture);
    }
  };
  const observer = new ResizeObserver(() => {
    const { clientHeight, clientWidth } = canvas;
    if (!isTouched && clientWidth > 0 && clientWidth !== canvas.width) {
      canvas.width = clientWidth;
      canvas.height = clientHeight;
      draw();
      void load();
    }
  });
  observer.observe(canvas);
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
  return {
    rub(from: Point, to: Point) {
      isTouched = true;
      if (pen) {
        pen.globalCompositeOperation = "destination-out";
        pen.lineCap = "round";
        pen.lineWidth = brush * 2;
        pen.beginPath();
        pen.moveTo(from.left, from.top);
        pen.lineTo(to.left, to.top);
        pen.stroke();
      }
    },
    /** How much is gone, in percent. A canvas with a foreign picture does not tell. */
    share() {
      const { height, width } = canvas;
      try {
        const pixels = pen?.getImageData(0, 0, width, height).data ?? [];
        let gone = 0;
        for (let index = 3; index < pixels.length; index += 4) {
          gone += (pixels[index] ?? 0) <= erased ? 1 : 0;
        }
        return (gone / (width * height)) * 100;
      } catch {
        // The caller then counts the length of the strokes.
      }
    },
  };
};

/** Report strokes on the button. A short press counts as a click. */
const watchStrokes = (
  button: HTMLElement,
  cover: ReturnType<typeof createCover>,
  { onClick, onStroke }: { onClick: () => void; onStroke: () => void }
) => {
  let start: Point | undefined;
  let last: Point = { left: 0, top: 0 };
  let length = 0;
  let moves = 0;
  let isDrag = false;
  const at = ({ clientX, clientY }: PointerEvent) => {
    const { left, top } = button.getBoundingClientRect();
    return { left: clientX - left, top: clientY - top };
  };
  const end = () => {
    if (start) {
      start = undefined;
      onStroke();
    }
  };
  button.addEventListener("pointerdown", (event) => {
    if (event.button === 0) {
      start = at(event);
      last = start;
      isDrag = false;
      cover.rub(start, start);
    }
  });
  button.addEventListener("pointermove", (event) => {
    if (!start) {
      return;
    }
    if (event.buttons === 0) {
      end();
      return;
    }
    const point = at(event);
    length += distance(last, point);
    isDrag ||= distance(start, point) > clickSlack;
    cover.rub(last, point);
    last = point;
    moves += 1;
    if (moves % sampling === 0) {
      onStroke();
    }
  });
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.addEventListener("click", ({ detail }) => {
    // A key press has no pointer, so it counts even after a drag.
    if (detail === 0 || !isDrag) {
      onClick();
    }
    isDrag = false;
  });
  return { length: () => length };
};

/** Draw an offer under a layer that the visitor rubs away. */
export const buildScratchCard = (block: Block, context: BlockContext) => {
  const { action, data, id, styling } = block;
  const { act, check, personalize, signal, theme } = context;
  const type = action?.type ?? "";
  const html = textOf(fieldsOf(data.content).html) ?? "";
  const content = element(
    "div",
    { class: "rich", id: `scratch-card-content-${id}` },
    renderRich(personalize(html), theme)
  );
  paintRich(content, theme);
  content.inert = true;
  const canvas = element("canvas", { "aria-hidden": "true", class: "cover" });
  const button = element("button", {
    "aria-label": textOf(data.promptText) || "Reveal offer",
    class: "scratcher",
    "data-action-id": action?.id,
    type: "button",
  });
  const node = element(
    "div",
    {
      class: `scratch ${textOf(data.classname) || "klaviyo-scratch-card"}`,
      tabindex: -1,
    },
    content,
    canvas,
    button
  );
  const isWide = styling.fullWidth !== false;
  const side = isWide ? undefined : styling.innerAlignment;
  paint(node, {
    "border-radius": size(numberIn(styling.borderRadius, 12)),
    height: size(numberIn(styling.height, 210)),
    "margin-left": side === "left" ? "0" : "auto",
    "margin-right": side === "right" ? "0" : "auto",
    width: isWide ? "100%" : size(numberIn(styling.width, 300)),
  });
  const cover = createCover(canvas, block, signal);
  let isRevealed = false;
  const reveal = () => {
    if (isRevealed || (strict.has(type) && !check())) {
      return;
    }
    isRevealed = true;
    content.inert = false;
    canvas.classList.add("gone");
    later(signal, fade, () => canvas.remove());
    if (!action) {
      button.remove();
      return;
    }
    if (patient.has(type)) {
      button.remove();
      node.focus({ preventScroll: true });
      later(signal, pause, () => act(block, node));
      return;
    }
    button.removeAttribute("aria-label");
    button.setAttribute("aria-labelledby", content.id);
    button.classList.add("open");
    act(block, button);
  };
  const strokes = watchStrokes(button, cover, {
    onClick() {
      if (isRevealed) {
        act(block, button);
      } else {
        reveal();
      }
    },
    onStroke() {
      const share = isRevealed ? 0 : cover.share();
      const { clientHeight, clientWidth } = node;
      const isDone =
        share === undefined
          ? strokes.length() >= 2 * (clientWidth + clientHeight)
          : share >= numberIn(data.revealThreshold, 50);
      if (isDone) {
        reveal();
      }
    },
  });
  return node;
};
