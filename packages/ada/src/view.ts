import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";
import type { WidgetHost } from "@ownside/widget/host";
import { createScope } from "@ownside/widget/scope";
import type { Scope } from "@ownside/widget/scope";
import { readableOn } from "@ownside/widget/theme";
import type { Theme } from "@ownside/widget/theme";

import { appearanceOf } from "./branding.js";
import type { Appearance } from "./branding.js";
import { createBubbles } from "./bubble-view.js";
import { createChat } from "./chat-view.js";
import type { Chat } from "./chat-view.js";
import { textColorOf } from "./contrast.js";
import { isPhone } from "./device.js";
import type { Engine } from "./engine.js";
import { directionOf } from "./labels.js";
import { createLauncher } from "./launcher-view.js";
import type { ThemeMode } from "./options.js";
import { styles } from "./styles.js";
import { createTooltip } from "./tooltip-view.js";
import type { Ui } from "./ui.js";
import { createCallCard } from "./voice-card.js";

const layers = { bubble: 9999, chat: 10_010, launcher: 10_000, mask: 9998 };
const entryId = "ada-entry";

/** Colors and sizes that the account and the page chose, as custom properties. */
const paint = ({ element: node }: WidgetHost, appearance: Appearance) => {
  const { headerColor, headerTextColor, launcher, square, textOverAccent } =
    appearance;
  const { textSize, tint } = appearance;
  const values = {
    "--ada-accent-dark": tint && textColorOf(tint, "dark"),
    "--ada-accent-light": tint && textColorOf(tint, "light"),
    "--ada-header": headerColor,
    "--ada-header-text":
      headerTextColor ?? (headerColor && readableOn(headerColor)),
    "--ada-launcher": launcher.color,
    "--ada-launcher-size": `${launcher.size}px`,
    "--ada-launcher-text": textOverAccent ?? readableOn(launcher.color),
    "--ownside-on-accent": textOverAccent,
  } satisfies Record<string, string | undefined>;
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) {
      node.style.setProperty(name, value);
    }
  }
  node.classList.toggle("large", textSize === "large");
  node.classList.toggle("small", textSize === "small");
  node.classList.toggle("square", square);
};

const isInside = (node: HTMLElement | undefined) =>
  node !== undefined && document.activeElement === node;

/** Put the launcher, the invitations and the chat window on the page. */
export const createView = (engine: Engine) => {
  const { context, isInline, state } = engine;
  const { account, labels, options } = context;
  const scope = createScope();
  let mode: ThemeMode = options.theme ?? account.look.theme;
  let { language } = labels;
  let appearance = appearanceOf(account, options, language);

  const themeOf = (): Theme => ({
    accent: appearance.tint,
    mode: mode === "auto" ? "system" : mode,
  });
  const isLeft = () =>
    options.align === "left" ||
    (options.align === "auto" && directionOf(language) === "rtl");

  const parent = options.parentElement;
  const place =
    parent instanceof HTMLElement
      ? parent
      : parent && document.querySelector(`#${parent}`);
  const entry = element("div", { id: entryId });
  if (!isInline) {
    document.body.append(entry);
    scope.add(() => entry.remove());
  }
  const hosts: WidgetHost[] = [];
  const host = (name: string, zIndex: number) => {
    const created = createHost({
      dir: directionOf(language),
      id: `ada-${name}-frame`,
      lang: language,
      parent: isInline && place ? place : entry,
      styles,
      theme: themeOf(),
      zIndex,
    });
    created.element.dataset.part = name;
    created.element.hidden = true;
    hosts.push(created);
    scope.add(created.dispose);
    return created;
  };
  const dress = () => {
    for (const each of hosts) {
      each.setTheme(themeOf());
      paint(each, appearance);
      each.element.lang = language;
      each.element.dir = directionOf(language);
      each.element.classList.toggle("left", isLeft());
    }
  };

  const mask =
    options.hideMask === false && !isInline && !isPhone()
      ? host("drawer-mask", layers.mask)
      : undefined;
  mask?.element.addEventListener("click", () => engine.hide());
  const buttonHost = isInline ? undefined : host("button", layers.launcher);
  const bubbleHost = isInline ? undefined : host("intro", layers.bubble);
  const chatHost = host("chat", layers.chat);
  chatHost.element.classList.toggle("inline", isInline);
  chatHost.element.classList.toggle("phone", isPhone() && !isInline);
  const callHost = isInline ? undefined : host("call", layers.launcher);
  const card = callHost && createCallCard(callHost.root, engine, scope);
  const launcher = buttonHost && createLauncher(buttonHost.root, engine);
  const bubbles = bubbleHost && createBubbles(bubbleHost.root, engine, scope);

  let banner: string | null = null;
  let part: Scope = createScope();
  let chat: Chat | undefined;
  scope.add(() => part.dispose());

  /** Build the window again after a change of the language. The typed text stays. */
  const build = () => {
    const typed = chat?.composer.text ?? "";
    part.dispose();
    part = createScope();
    const { root } = chatHost;
    const ui: Ui = {
      appearance,
      engine,
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      refresh: () => update(),
      root,
      scope: part,
      text: (key, values) => labels.text(key, values),
      tooltip: createTooltip(root, part),
    };
    chat = createChat(ui);
    chat.setBanner(banner);
    if (typed) {
      chat.composer.setText(typed);
    }
  };

  let wasOpen = false;
  let wantsFocus = false;
  /** Show the launcher, the messages next to it or the card of a call. */
  const updateOutside = (isOpen: boolean, isChange: boolean) => {
    launcher?.update(appearance);
    launcher?.node.classList.toggle("covered", isOpen);
    if (bubbleHost && bubbles) {
      bubbleHost.element.hidden = !bubbles.update() || isOpen;
    }
    const isCall = card?.update() === true;
    if (callHost) {
      callHost.element.hidden = !isCall || isOpen;
    }
    if (isCall && isChange && !isOpen) {
      card?.focus();
    }
    if (buttonHost) {
      buttonHost.element.hidden = isCall && !isOpen;
    }
  };
  const moveFocus = (isOpen: boolean, isChange: boolean, hadFocus: boolean) => {
    if (wantsFocus && isOpen && !state.activating) {
      wantsFocus = false;
      chat?.composer.focus();
    }
    if (isChange && !isOpen && hadFocus) {
      launcher?.node.focus({ preventScroll: true });
    }
  };
  const update = () => {
    if (!scope.active) {
      return;
    }
    if (labels.language !== language) {
      ({ language } = labels);
      appearance = appearanceOf(account, options, language);
      dress();
      build();
    }
    const isOpen = state.opened || isInline;
    const isChange = isOpen !== wasOpen;
    if (isChange && isOpen) {
      wantsFocus =
        !isInline &&
        !isPhone() &&
        (isInside(buttonHost?.element) || isInside(bubbleHost?.element));
    }
    const hadFocus = isInside(chatHost.element);
    chatHost.element.hidden = !isOpen;
    if (mask) {
      mask.element.hidden = !isOpen;
    }
    updateOutside(isOpen, isChange);
    wasOpen = isOpen;
    chat?.update();
    if (isChange && isOpen) {
      chat?.thread.reveal();
    }
    moveFocus(isOpen, isChange, hadFocus);
  };

  /** Phones shrink the visible part of the page when the keyboard opens. */
  const fit = () => {
    const { visualViewport } = globalThis;
    if (visualViewport) {
      const { style } = chatHost.element;
      style.setProperty("--ada-top", `${visualViewport.offsetTop}px`);
      style.setProperty("--ada-height", `${visualViewport.height}px`);
    }
  };
  if (chatHost.element.classList.contains("phone") && visualViewport) {
    scope.listen(visualViewport, "resize", fit);
    scope.listen(visualViewport, "scroll", fit);
    fit();
  }
  scope.listen(document, "keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && mask) {
      engine.hide();
    }
  });

  dress();
  build();
  update();
  const stop = engine.subscribe(update);
  scope.add(() => stop());

  return {
    dispose: () => scope.dispose(),
    setBanner(label: string | null) {
      banner = label;
      chat?.setBanner(label);
    },
    setText(text: string) {
      chat?.composer.setText(text);
    },
    setTheme(theme: ThemeMode) {
      mode = theme;
      dress();
    },
  };
};
