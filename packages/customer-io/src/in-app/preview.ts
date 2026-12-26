import { parseFields, textOf } from "@ownside/analytics-js/values";
import { every } from "@ownside/core/client";

import { isWidePlace, needsReload, placeOf } from "./display.js";
import { find } from "./dom.js";
import { pickElement } from "./element-picker.js";
import type { Frames } from "./frames.js";
import type { MessageApi } from "./message-api.js";
import type { MessageBoard } from "./message-board.js";
import { leaveBrowser, returnToBrowser } from "./message-storage.js";
import { drawPreviewBar, removePreviewBar } from "./preview-bar.js";
import type { PreviewHooks, Session } from "./session.js";
import type {
  DisplaySettings,
  DisplayType,
  ShownMessage,
  StepDisplay,
} from "./types.js";
import type { Visitor } from "./visitor.js";

const idParameter = "cioPreviewId";
const settingsParameter = "cioPreviewSettings";
const stepsKey = "gist.previewBar.steps";
const collapsedKey = "gist.previewBar.collapsed";

export const readPreviewId = () =>
  new URLSearchParams(location.search).get(idParameter);
/** The step to start with, which the last page put into the address. */
const readStart = () => {
  try {
    const encoded = new URLSearchParams(location.search).get(settingsParameter);
    const start = encoded ? parseFields(atob(encoded)) : undefined;
    return {
      displayType: textOf(start?.displayType),
      stepName: textOf(start?.stepName),
    };
  } catch {
    return {};
  }
};
const readTab = (key: string) => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeTab = (key: string, value: string | null) => {
  try {
    if (value === null) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, value);
    }
  } catch {
    // The browser can deny storage.
  }
};

/** A message inside an element needs one before it can show. */
const isPlaceable = ({ displayType, elementSelector }: DisplaySettings) =>
  (displayType !== "inline" && displayType !== "tooltip") ||
  Boolean(elementSelector?.trim());
/** Settings that belong to one way to show a message. */
const switchType = (
  settings: DisplaySettings,
  displayType: DisplayType
): DisplaySettings => {
  const {
    elementSelector,
    modalPosition,
    overlayPosition,
    tooltipPosition,
    ...rest
  } = settings;
  const kept = { ...rest, displayType, maxWidth: rest.maxWidth ?? 414 };
  if (displayType === "modal") {
    return { ...kept, modalPosition: modalPosition ?? "center" };
  }
  if (displayType === "overlay") {
    return { ...kept, overlayPosition: overlayPosition ?? "topCenter" };
  }
  const target = elementSelector === undefined ? {} : { elementSelector };
  if (displayType === "inline") {
    return { ...rest, ...target, displayType };
  }
  const { dismissOutsideClick: _click, overlayColor: _color, ...plain } = rest;
  return {
    ...plain,
    ...target,
    displayType: "tooltip",
    tooltipPosition: tooltipPosition ?? "top",
  };
};

interface PreviewParts {
  api: MessageApi;
  board: MessageBoard;
  frames: Frames;
  visitor: Visitor;
}

/** Lets a marketer move a message around on the page before it goes out. */
export class Preview implements PreviewHooks {
  /** Seconds until the session ends, once the message was closed. */
  countdown: number | undefined;
  closesTab = true;
  collapsed = readTab(collapsedKey) === "true";
  picking = false;
  settings: DisplaySettings = {};
  step: string | null = null;
  steps: StepDisplay[] = [];
  /** What the page had in the elements that now hold the message. */
  readonly #content = new Map<string, Node[]>();
  readonly #id: string;
  #instance: string | undefined;
  readonly #parts: PreviewParts;
  readonly #session: Session;
  #start: ReturnType<typeof readStart>;

  constructor(session: Session, parts: PreviewParts, id: string) {
    this.#session = session;
    this.#parts = parts;
    this.#id = id;
    this.#start = readStart();
    leaveBrowser();
    parts.visitor.forgetJwt();
    parts.visitor.setUser(id);
    session.signal.addEventListener("abort", () => this.#clear(), {
      once: true,
    });
    this.draw();
  }

  get #message() {
    return this.#session.find(this.#instance);
  }

  /** The ID comes from the address of the page, so it must not add to the path. */
  get #path() {
    return `/api/v1/preview/${encodeURIComponent(this.#id)}`;
  }

  get isEditing() {
    return this.#instance !== undefined;
  }

  draw() {
    drawPreviewBar(this);
  }

  toggle() {
    this.collapsed = !this.collapsed;
    writeTab(collapsedKey, String(this.collapsed));
    this.draw();
  }

  keepTab() {
    this.closesTab = false;
    this.draw();
  }

  loaded(message: ShownMessage) {
    if (this.countdown !== undefined) {
      return;
    }
    this.#instance = message.instanceId;
    const { displaySettings } = message;
    if (Array.isArray(displaySettings)) {
      this.steps = displaySettings;
      this.#restoreSteps();
      const [first] = this.steps;
      if (first && this.step === null) {
        this.step = first.stepName;
        this.settings = { ...first.displaySettings };
      }
    } else if (displaySettings) {
      this.settings = { ...displaySettings };
    }
    const { displayType, stepName } = this.#start;
    this.#start = {};
    const wanted = this.steps.find((entry) => entry.stepName === stepName);
    if (!wanted) {
      this.draw();
      return;
    }
    this.step = wanted.stepName;
    this.settings = { ...wanted.displaySettings };
    if (displayType) {
      // SAFETY: Only this class writes the parameter, from the same type.
      this.settings.displayType = displayType as DisplayType;
    }
    this.draw();
    if (isPlaceable(this.settings)) {
      void this.#parts.board.move(message, this.step, this.settings);
    } else {
      void this.pick();
    }
  }

  /** Apply changes from the last page, which the server may not have yet. */
  #restoreSteps() {
    try {
      const saved: StepDisplay[] = JSON.parse(readTab(stepsKey) ?? "[]");
      for (const step of this.steps) {
        const changed = saved.find(
          ({ stepName }) => stepName === step.stepName
        );
        if (changed?.displaySettings) {
          step.displaySettings = {
            ...step.displaySettings,
            ...changed.displaySettings,
          };
        }
      }
    } catch {
      // The tab holds no steps that can be read.
    }
  }

  stepChanged(step: string, message: ShownMessage) {
    if (this.countdown !== undefined || !message) {
      return;
    }
    this.step = step;
    const known = this.steps.find(({ stepName }) => stepName === step);
    if (known) {
      this.settings = { ...known.displaySettings };
    }
    this.draw();
  }

  async openStep(name: string) {
    const wanted = this.steps.find(({ stepName }) => stepName === name);
    const message = this.#message;
    if (!wanted) {
      return;
    }
    this.step = name;
    this.settings = { ...wanted.displaySettings };
    this.draw();
    if (message && isPlaceable(this.settings)) {
      await this.#parts.board.move(message, name, this.settings);
    }
  }

  async changeType(type: DisplayType) {
    const before = this.settings.elementSelector;
    await this.change(switchType(this.settings, type));
    if (type !== "inline" && type !== "tooltip") {
      this.#restore(before);
    }
    this.draw();
  }

  async change(settings: DisplaySettings) {
    const { displayType, overlayPosition } = settings;
    if (displayType === "overlay" && isWidePlace(placeOf(overlayPosition))) {
      const { maxWidth: _width, ...rest } = settings;
      this.settings = rest;
    } else {
      this.settings = settings;
    }
    const step = this.steps.find(({ stepName }) => stepName === this.step);
    if (step) {
      step.displaySettings = { ...this.settings };
    }
    const message = this.#message;
    if (!message) {
      return;
    }
    if (isPlaceable(this.settings)) {
      this.#parts.frames.sendSteps(message);
      if (needsReload(message, this.settings)) {
        await this.#parts.board.move(message, this.step, this.settings);
      }
    }
    const reply = await this.#save();
    if (reply?.status === 404 && this.#instance) {
      await this.#parts.board.close(this.#instance);
    }
  }

  /** Move the message to another element and put the page back behind it. */
  async changeTarget(target: string) {
    const before = this.settings.elementSelector;
    this.#remember(target);
    await this.change({ ...this.settings, elementSelector: target });
    if (before !== target) {
      this.#restore(before);
    }
    this.draw();
  }

  async pick() {
    const message = this.#message;
    if (this.picking) {
      return;
    }
    this.picking = true;
    this.draw();
    if (message) {
      await this.#parts.board.lift(message);
    }
    this.#restore(this.settings.elementSelector);
    const picked = await pickElement(
      this.#session.signal,
      drawPreviewBar(this)
    );
    this.picking = false;
    if (this.#session.signal.aborted) {
      return;
    }
    if (picked) {
      const isMoved = picked !== this.settings.elementSelector;
      await this.changeTarget(picked);
      if (!isMoved && message) {
        await this.#parts.board.reload(message, this.step);
      }
    } else {
      if (message && isPlaceable(this.settings)) {
        await this.#parts.board.reload(message, this.step);
      }
      this.draw();
    }
  }

  #remember(target: string) {
    const element = find(target);
    if (element && !this.#content.has(target)) {
      this.#content.set(target, [...element.childNodes]);
    }
  }

  #restore(target: string | undefined) {
    const nodes = this.#content.get(target ?? "");
    if (nodes) {
      find(target)?.replaceChildren(...nodes);
    }
  }

  #save() {
    writeTab(stepsKey, JSON.stringify(this.steps));
    return this.#parts.api.send(this.#path, {
      body: this.steps,
      method: "POST",
    });
  }

  async flush() {
    await this.#save();
  }

  /** Go on with the preview on another page of the same site. */
  pageAddress(target: string, step: string, displayType: string | undefined) {
    const url = new URL(target, location.href);
    if (url.origin !== location.origin) {
      return target;
    }
    url.searchParams.set(idParameter, this.#id);
    url.searchParams.set(
      settingsParameter,
      btoa(JSON.stringify({ displayType, stepName: step }))
    );
    return url.href;
  }

  async end() {
    if (this.#instance) {
      await this.#parts.board.close(this.#instance);
    }
  }

  ended() {
    const { signal } = this.#session;
    if (this.countdown !== undefined || signal.aborted) {
      return;
    }
    for (const target of this.#content.keys()) {
      this.#restore(target);
    }
    this.#content.clear();
    this.#instance = undefined;
    this.steps = [];
    this.settings = {};
    this.step = null;
    this.closesTab = true;
    this.countdown = 5;
    void this.#parts.api.send(this.#path, {
      method: "DELETE",
    });
    const url = new URL(location.href);
    url.searchParams.delete(idParameter);
    url.searchParams.delete(settingsParameter);
    history.replaceState(null, "", url);
    this.draw();
    const stop = every(signal, 1000, () => {
      this.countdown = (this.countdown ?? 1) - 1;
      if (this.countdown > 0) {
        this.draw();
        return;
      }
      stop();
      this.#finish();
    });
  }

  #finish() {
    writeTab(stepsKey, null);
    this.#parts.visitor.forgetUser();
    returnToBrowser();
    this.countdown = undefined;
    this.#clear();
    if (this.closesTab) {
      // The browser only closes a tab that a script opened.
      window.close();
      location.reload();
    }
  }

  #clear() {
    for (const target of this.#content.keys()) {
      this.#restore(target);
    }
    removePreviewBar();
  }
}
