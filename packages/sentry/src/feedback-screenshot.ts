import type { Attachment } from "./events.js";
import { closeIcon, element } from "./feedback-elements.js";
import type { FeedbackSettings } from "./feedback-options.js";
import { createEditorStyle } from "./feedback-styles.js";
import type { Integration } from "./options.js";

type Tool = "hide" | "highlight";
interface Area {
  height: number;
  left: number;
  tool: Tool;
  top: number;
  width: number;
}
interface EditorParts {
  /** Holds the whole form, which must not be in the picture. */
  dialog: HTMLElement;
  options: FeedbackSettings;
}
/** A screenshot that the visitor can mark before sending it. */
export interface ScreenshotInput {
  /** Take a new screenshot and return the editor for it. */
  open: (onError: (error: Error) => void) => HTMLElement;
  close: () => void;
  value: () => Promise<Attachment | undefined>;
}
export interface FeedbackScreenshot extends Integration {
  createInput: (parts: EditorParts) => ScreenshotInput;
}

/** Display options that TypeScript does not know yet. */
interface CaptureOptions extends DisplayMediaStreamOptions {
  monitorTypeSurfaces: "exclude";
  preferCurrentTab: boolean;
  selfBrowserSurface: "include";
  surfaceSwitching: "exclude";
}
/** Ask for the picture of this tab and copy one frame of it. */
const capture = async (signal: AbortSignal) => {
  const options: CaptureOptions = {
    audio: false,
    monitorTypeSurfaces: "exclude",
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
    video: {
      height: innerHeight * devicePixelRatio,
      width: innerWidth * devicePixelRatio,
    },
  };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  const video = document.createElement("video");
  try {
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    signal.throwIfAborted();
    const picture = document.createElement("canvas");
    picture.width = video.videoWidth;
    picture.height = video.videoHeight;
    picture.getContext("2d", { alpha: false })?.drawImage(video, 0, 0);
    return picture;
  } finally {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    video.srcObject = null;
  }
};

const paintArea = (
  context: CanvasRenderingContext2D,
  { height, left, tool, top, width }: Area,
  color: string
) => {
  if (tool === "hide") {
    context.fillStyle = "rgb(0, 0, 0)";
    context.fillRect(left, top, width, height);
    return;
  }
  // The shadow also applies to areas that the visitor hides afterwards.
  context.shadowColor = "rgba(0, 0, 0, 0.7)";
  context.shadowBlur = 50;
  context.fillStyle = color;
  context.fillRect(left - 1, top - 1, width + 2, height + 2);
  context.clearRect(left, top, width, height);
};
/** Dim the picture and draw the marked areas, on an empty canvas of the same size. */
const paintMarks = (
  canvas: HTMLCanvasElement,
  picture: HTMLCanvasElement,
  areas: Area[],
  color: string
) => {
  // Setting a size also clears the canvas and its drawing state.
  canvas.width = picture.width;
  canvas.height = picture.height;
  const context = canvas.getContext("2d");
  if (!context || areas.length === 0) {
    return;
  }
  context.fillStyle = "rgba(0, 0, 0, 0.25)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const area of areas) {
    paintArea(context, area, color);
  }
};

const markColor = ({ id }: FeedbackSettings) => {
  const host = document.querySelector(`#${id}`);
  if (!host) {
    return "white";
  }
  const style = getComputedStyle(host);
  return (
    style.getPropertyValue("--button-primary-background") ||
    style.getPropertyValue("--accent-background")
  );
};
const place = (
  { style }: HTMLElement,
  box: Partial<Record<"height" | "left" | "top" | "width", number>>,
  scale: number
) => {
  for (const [name, value] of Object.entries(box)) {
    style.setProperty(name, `${value * scale}px`);
  }
};

/** Lets the visitor draw areas over a screenshot. */
class ScreenshotEditor {
  readonly areas: Area[] = [];
  readonly #picture: HTMLCanvasElement;
  readonly #options: FeedbackSettings;
  readonly #signal: AbortSignal;
  readonly #color: string;
  readonly #background = element("canvas", { id: "background" });
  readonly #foreground = element("canvas", { id: "foreground" });
  readonly #surface = element("div");
  readonly #container = element(
    "div",
    { class: "editor__canvas-container" },
    this.#background,
    this.#foreground,
    this.#surface
  );
  #scale = 1;
  #tool: Tool | undefined = "highlight";

  constructor(
    picture: HTMLCanvasElement,
    options: FeedbackSettings,
    signal: AbortSignal
  ) {
    this.#picture = picture;
    this.#options = options;
    this.#signal = signal;
    this.#color = markColor(options);
  }

  /** Fill the editor element. It must be on the page already to have a size. */
  render(target: HTMLElement) {
    target.className = "editor";
    target.replaceChildren(
      createEditorStyle(this.#options.styleNonce),
      element("div", { class: "editor__image-container" }, this.#container),
      this.#toolbar()
    );
    const { height, width } = this.#picture;
    this.#background.width = width;
    this.#background.height = height;
    this.#background.getContext("2d")?.drawImage(this.#picture, 0, 0);
    this.#surface.addEventListener("mousedown", (event) => this.#draw(event));
    const observer = new ResizeObserver(() => this.#fit());
    observer.observe(this.#container);
    this.#signal.addEventListener("abort", () => observer.disconnect());
    this.#paint();
    this.#fit();
  }
  /** The screenshot with its marks. */
  output() {
    const canvas = document.createElement("canvas");
    const marks = document.createElement("canvas");
    canvas.width = this.#picture.width;
    canvas.height = this.#picture.height;
    paintMarks(marks, this.#picture, this.areas, this.#color);
    const context = canvas.getContext("2d");
    context?.drawImage(this.#picture, 0, 0);
    context?.drawImage(marks, 0, 0);
    return canvas;
  }

  #toolbar() {
    const { hideToolText, highlightToolText } = this.#options;
    const tools: [Tool, HTMLButtonElement][] = [
      ["highlight", element("button", { type: "button" }, highlightToolText)],
      ["hide", element("button", { type: "button" }, hideToolText)],
    ];
    const update = () => {
      for (const [tool, button] of tools) {
        const active = tool === this.#tool;
        // Breadcrumbs show the class, so the space stays as in the original.
        button.className = `editor__tool ${active ? "editor__tool--active" : ""}`;
      }
    };
    for (const [tool, button] of tools) {
      button.addEventListener("click", () => {
        this.#tool = this.#tool === tool ? undefined : tool;
        update();
      });
    }
    update();
    return element(
      "div",
      { class: "editor__tool-container" },
      element(
        "div",
        { class: "editor__tool-bar" },
        ...tools.map(([, button]) => button)
      )
    );
  }

  /** Follow the size of the dialog. */
  #fit() {
    const { clientHeight, clientWidth } = this.#container;
    const { height, width } = this.#picture;
    this.#scale = Math.min(clientWidth / width, clientHeight / height);
    for (const layer of [this.#background, this.#foreground, this.#surface]) {
      place(layer, { height, width }, this.#scale);
    }
    this.#placeAreas();
  }
  #placeAreas() {
    this.#surface.replaceChildren(
      ...this.areas.map((area) => {
        const { height, left, top, width } = area;
        const remove = element(
          "button",
          { "aria-label": this.#options.removeHighlightText, type: "button" },
          closeIcon()
        );
        for (const name of ["mousedown", "mouseup"]) {
          remove.addEventListener(name, (event) => event.stopPropagation());
        }
        remove.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.areas.splice(this.areas.indexOf(area), 1);
          this.#paint();
          this.#placeAreas();
        });
        const box = element("div", { class: "editor__rect" }, remove);
        place(box, { height, left, top, width }, this.#scale);
        return box;
      })
    );
  }
  #paint(extra: Area[] = []) {
    paintMarks(
      this.#foreground,
      this.#picture,
      [...this.areas, ...extra],
      this.#color
    );
  }

  /** Follow the pointer until the visitor releases it, also outside the picture. */
  #draw({ clientX: startX, clientY: startY }: MouseEvent) {
    const tool = this.#tool;
    if (!tool) {
      return;
    }
    const { x: left, y: top } = this.#surface.getBoundingClientRect();
    const area = ({ clientX, clientY }: MouseEvent): Area => ({
      height: Math.abs(clientY - startY) / this.#scale,
      left: (Math.min(clientX, startX) - left) / this.#scale,
      tool,
      top: (Math.min(clientY, startY) - top) / this.#scale,
      width: Math.abs(clientX - startX) / this.#scale,
    });
    const drag = new AbortController();
    const signal = AbortSignal.any([drag.signal, this.#signal]);
    document.addEventListener(
      "mousemove",
      (event) => this.#paint([area(event)]),
      { signal }
    );
    document.addEventListener(
      "mouseup",
      (event) => {
        drag.abort();
        const drawn = area(event);
        if (drawn.width * this.#scale >= 1 && drawn.height * this.#scale >= 1) {
          this.areas.push(drawn);
        }
        this.#paint();
        this.#placeAreas();
      },
      { signal }
    );
  }
}

const createInput = ({ dialog, options }: EditorParts): ScreenshotInput => {
  let editor: ScreenshotEditor | undefined;
  let controller = new AbortController();
  const start = async (target: HTMLElement, { signal }: AbortController) => {
    dialog.style.display = "none";
    try {
      const picture = await capture(signal);
      dialog.style.display = "block";
      editor = new ScreenshotEditor(picture, options, signal);
      editor.render(target);
    } finally {
      dialog.style.display = "block";
    }
  };
  const close = () => {
    controller.abort();
    editor = undefined;
  };
  return {
    close,
    open(onError) {
      close();
      controller = new AbortController();
      const current = controller;
      const target = element("div");
      const run = async () => {
        try {
          await start(target, current);
        } catch (error) {
          if (!current.signal.aborted) {
            onError(error instanceof Error ? error : new Error(String(error)));
          }
        }
      };
      // The form adds the element to the page before the picture is ready.
      void run();
      return target;
    },
    async value() {
      const canvas = editor?.output();
      if (!canvas) {
        return;
      }
      const { promise, resolve } = Promise.withResolvers<Blob | null>();
      canvas.toBlob(resolve, "image/png");
      const blob = await promise;
      return blob
        ? {
            contentType: "application/png",
            data: new Uint8Array(await blob.arrayBuffer()),
            filename: "screenshot.png",
          }
        : undefined;
    },
  };
};

/** Adds screenshots to the feedback form. */
export const feedbackScreenshotIntegration = (): FeedbackScreenshot => ({
  createInput,
  name: "FeedbackScreenshot",
});

/** Phones and tablets cannot share a tab, and insecure pages may not. */
export const canTakeScreenshot = () => {
  const { maxTouchPoints, userAgent } = navigator;
  const mobile =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/iu.test(
      userAgent
    ) ||
    (/Macintosh/iu.test(userAgent) && maxTouchPoints > 1);
  return !mobile && isSecureContext;
};
