import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";

import type { FrameContext, ReceivedMessage } from "./frame-messages.js";
import {
  createMessageId,
  isBelow,
  names,
  post,
  receive,
} from "./frame-messages.js";
import { scrollToElement } from "./guide-scroll.js";
import { watchElement, watchTyping } from "./guide-triggers.js";
import { isFrame } from "./nodes.js";
import type { ElementRule } from "./selectors.js";
import { findAll, findRule } from "./selectors.js";
import { isShown } from "./visibility.js";

const attempts = [0, 1000, 2000];
/** How many messages wait until the page has introduced itself. */
const longestQueue = 100;
/** Messages that carry nothing about the visitor. They may go to any origin. */
const introductions = new Set<string>([
  names.elementRect,
  names.elementRectAtTop,
  names.findParent,
  names.findTop,
  names.register,
  names.unregister,
]);
interface WaitingMessage {
  content: Fields;
  request: string;
  type: string;
}
export interface LinkContext extends FrameContext {
  onProperties: (content: Fields) => void;
  onRules: (rules: Value) => void;
  onSettings: (content: Fields) => void;
  /** Read properties that belong to elements of this frame. */
  resolve: (ids: Value[]) => Fields;
}
const ruleOf = (value: Value): ElementRule => {
  const fields = fieldsOf(value);
  const rule: ElementRule = {};
  if (fields.matchCssSelector) {
    rule.selector = textOf(fields.cssSelector) ?? "";
  }
  const operator = textOf(fields.textRuleOperator);
  if (fields.matchTextRule && operator) {
    const [expected] = listOf(fields.textRuleValues);
    rule.text = { operator, value: String(expected ?? "") };
  }
  return rule;
};
const ancestor = (length: number) => {
  let current: Window = window;
  for (let count = 0; count < length; count += 1) {
    current = current.parent;
  }
  return current;
};

/** Connects PX in a frame with the copy that runs in the page around it. */
export class FrameLink {
  /** Names this frame in messages. */
  readonly id = createMessageId();
  readonly #answers = new Map<string, (content: Fields) => void>();
  readonly #context: LinkContext;
  #top: Window = window.top ?? window.parent;
  /** The origin of the page, once it has sent a message that PX trusts. */
  #topOrigin: string | undefined;
  readonly #registration = createMessageId();
  #waiting: WaitingMessage[] = [];
  #watch = new AbortController();
  constructor(context: LinkContext) {
    this.#context = context;
  }
  /** Tell the page that this frame has PX, and do what the page asks for. */
  start() {
    const { settings, signal } = this.#context;
    receive(this.#context, (message) => {
      const { content, origin, request, source, type } = message;
      if (source === this.#top) {
        this.#topOrigin = origin;
        this.#sendWaiting();
      }
      const isAnswer =
        type === names.findParentAnswer || type === names.findTopAnswer;
      if (isAnswer) {
        this.#answers.get(request)?.(content);
      } else if (source === this.#top) {
        this.#obey(message);
      } else if (isBelow(source)) {
        this.#relay(message);
      }
    });
    if (settings.is("discoverTopWindowPath")) {
      this.#findTop();
    } else {
      this.#register();
    }
    signal.addEventListener("abort", () => this.#leave(), { once: true });
    if (settings.is("cleanIframeCache")) {
      window.addEventListener(
        "pagehide",
        ({ persisted }) => {
          if (!persisted) {
            this.#leave();
          }
        },
        { signal }
      );
    }
  }
  /**
   * Send a message to the page. What a visitor does goes only to the origin that has
   * introduced itself, so it waits for that.
   */
  send(type: string, content: Fields, request = createMessageId()) {
    const { settings, signal } = this.#context;
    if (this.#target || introductions.has(type)) {
      this.#post(this.#top, type, content, request);
      return;
    }
    if (signal.aborted || !settings.is("enableTag")) {
      return;
    }
    if (this.#waiting.length < longestQueue) {
      this.#waiting.push({ content, request, type });
    }
    // The page may have started after the last registration.
    this.#post(this.#top, names.register, {}, this.#registration);
  }
  get #target() {
    return this.#context.settings.text("trustedOrigin") || this.#topOrigin;
  }
  /** Drop what waits for the page, because the visitor refused. */
  forget() {
    this.#waiting = [];
  }
  #sendWaiting() {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const { content, request, type } of waiting) {
      this.#post(this.#top, type, content, request);
    }
  }
  #post(target: Window, type: string, content: Fields, request: string) {
    post(
      target,
      { content, frame: this.id, request, type },
      (target === this.#top
        ? this.#target
        : this.#context.settings.text("trustedOrigin")) || "*"
    );
  }
  /** The page may not be ready yet, so the frame says it a few times. */
  #repeat(task: () => void) {
    for (const delay of attempts) {
      later(this.#context.signal, delay, task);
    }
  }
  #register() {
    const request = this.#registration;
    this.#repeat(() => {
      this.send(names.register, {}, request);
      if (window.parent !== this.#top) {
        this.#post(window.parent, names.register, {}, request);
      }
    });
  }
  #leave() {
    this.#watch.abort();
    this.forget();
    this.send(names.unregister, {});
  }
  /** Ask the frames around this one which window PX regards as the page. */
  #findTop() {
    const request = createMessageId();
    let isFound = false;
    this.#answers.set(request, ({ iframesPath }) => {
      if (!isFound) {
        isFound = true;
        this.#answers.delete(request);
        this.#top = ancestor(listOf(iframesPath).length);
        this.#topOrigin = undefined;
        this.#register();
      }
    });
    this.#repeat(() => {
      if (!isFound) {
        this.#post(
          window.parent,
          names.findTop,
          { iframesPath: [this.id] },
          request
        );
      }
    });
  }
  /** Help frames inside of this one to reach the page. */
  #relay({ content, origin, request, source, type }: ReceivedMessage) {
    if (type === names.elementRect) {
      const holder = this.#holderOf(
        source,
        numberOf(content.parentIframePathLength) ?? 1
      );
      if (holder) {
        const area = fieldsOf(content.elementRect);
        const { left, top } = holder.getBoundingClientRect();
        this.#sendArea(
          {
            ...area,
            bottom: Number(area.bottom) + top,
            left: Number(area.left) + left,
            right: Number(area.right) + left,
            top: Number(area.top) + top,
          },
          request
        );
      }
    } else if (type === names.findTop) {
      const outer = createMessageId();
      const path = [...listOf(content.iframesPath), this.id];
      this.#answers.set(outer, (answer) => {
        this.#answers.delete(outer);
        post(
          source,
          {
            content: answer,
            frame: this.id,
            request,
            type: names.findTopAnswer,
          },
          origin
        );
      });
      this.#post(window.parent, names.findTop, { iframesPath: path }, outer);
    }
  }
  #holderOf(source: Window, length: number) {
    let current = source;
    for (let count = 1; count < length; count += 1) {
      current = current.parent;
    }
    return findAll(
      "iframe, frame",
      this.#context.settings.is("usesShadowDom")
    ).find((element) => isFrame(element) && element.contentWindow === current);
  }
  /** Each frame adds its own place until the area is one in the page. */
  #sendArea(elementRect: Fields, request: string) {
    const { settings } = this.#context;
    const isDirect = window.parent === this.#top;
    if (isDirect || !settings.is("allowTraverseSkip")) {
      const type = isDirect ? names.elementRectAtTop : names.elementRect;
      this.#post(window.parent, type, { elementRect }, request);
      return;
    }
    const question = createMessageId();
    this.#answers.set(question, ({ parentIframePathLength }) => {
      this.#answers.delete(question);
      const target = ancestor(Number(parentIframePathLength));
      const type =
        target === this.#top ? names.elementRectAtTop : names.elementRect;
      this.#post(
        target,
        type,
        { elementRect, parentIframePathLength },
        request
      );
    });
    this.send(names.findParent, {}, question);
  }
  #find(selector: Value) {
    const usesShadowDom = this.#context.settings.is("usesShadowDom");
    return findRule(ruleOf(selector), usesShadowDom) ?? undefined;
  }
  #obey({ content, request, type }: ReceivedMessage) {
    const { onProperties, onRules, onSettings, resolve } = this.#context;
    switch (type) {
      case names.exists: {
        this.#sayExists(content, request);
        break;
      }
      case names.locate: {
        this.#sayPlace(content, request);
        break;
      }
      case names.watch: {
        this.#watchElement(content, request);
        break;
      }
      case names.drop: {
        this.#watch.abort();
        break;
      }
      case names.text: {
        this.#sayText(content, request);
        break;
      }
      case names.rules: {
        onRules(content.rules);
        break;
      }
      case names.properties: {
        onProperties(content);
        break;
      }
      case names.settings: {
        onSettings(content);
        break;
      }
      case names.resolve: {
        const resolvedProperties = resolve(listOf(content.clickPropertyIds));
        this.send(names.resolveAnswer, { resolvedProperties }, request);
        break;
      }
      default: {
        // Messages for the editor of PX have no meaning here.
        break;
      }
    }
  }
  #sayExists(
    { elementSelector, scrollToElement: isScrolling }: Fields,
    request: string
  ) {
    const element = this.#find(elementSelector);
    const isVisible = element !== undefined && isShown(element);
    if (element && isScrolling) {
      scrollToElement(element, this.#context.settings);
    }
    this.send(
      names.existsAnswer,
      Object.fromEntries<Value>([
        ["exist", element !== undefined],
        ["isVisible", isVisible],
        ["count", element ? 1 : 0],
        ["attributes", []],
      ]),
      request
    );
  }
  #sayPlace({ elementSelector }: Fields, request: string) {
    const element = this.#find(elementSelector);
    if (element) {
      const { bottom, height, left, right, top, width } =
        element.getBoundingClientRect();
      const area = { bottom, height, left, right, top, width };
      this.#sendArea({ ...area, isVisible: isShown(element, true) }, request);
    }
  }
  #sayText({ cssSelector }: Fields, request: string) {
    const [element] = findAll(
      textOf(cssSelector) ?? "",
      this.#context.settings.is("usesShadowDom")
    );
    const text =
      element && isShown(element) ? (element.textContent ?? "").trim() : "";
    this.send(names.textAnswer, { text }, request);
  }
  #watchElement({ elementSelector, nextStepTrigger }: Fields, request: string) {
    this.#watch.abort();
    this.#watch = new AbortController();
    const element = this.#find(elementSelector);
    if (!element) {
      return;
    }
    const { signal } = this.#watch;
    const onUsed = () => this.send(names.clicked, {}, request);
    if (nextStepTrigger === "INPUT_TEXT_COMPLETION") {
      watchTyping(element, onUsed, signal);
    } else {
      watchElement(
        String(nextStepTrigger),
        element,
        this.#context.settings,
        onUsed,
        signal
      );
    }
  }
}
