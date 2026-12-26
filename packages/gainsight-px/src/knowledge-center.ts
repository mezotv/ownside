import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, textOf } from "@ownside/core/values";

import type { PxArgument } from "./arguments.js";
import { callbackOf, dataOf, recordOf } from "./arguments.js";
import type { Listener } from "./hub.js";
import { AnchorWatch } from "./kc-anchor.js";
import { trustsContent, trustsSettings } from "./kc-checksum.js";
import type { CenterConfig } from "./kc-config.js";
import { secondConfigOf } from "./kc-config.js";
import { firstConfigOf, firstContentOf } from "./kc-first.js";
import type { CenterParts } from "./kc-mounted.js";
import { MountedCenter } from "./kc-mounted.js";

const refreshDelay = 750;
const missing = {
  code: 404,
  message: "Not bot was found with id provided",
};
/** The settings of a knowledge center in an answer, whatever its generation. */
const settingsIn = ({ type, v1Config, v2Config }: Fields): Fields => ({
  ...fieldsOf(type === "V1" ? v1Config : v2Config),
  type,
});
interface MountOrigin {
  content?: Fields | undefined;
  isByCommand?: boolean;
  /** Runs once the content is on the page. */
  onLoaded?: (() => void) | undefined;
  onFailure?: (() => void) | undefined;
}
interface PageCenterEventMap {
  GAINSIGHT_PX_OPEN_ARTICLE: CustomEvent<Fields | null>;
}

/** Decides which knowledge center is on the page. */
export class KnowledgeCenter {
  readonly #parts: CenterParts;
  #center: MountedCenter | undefined;
  /** The current settings, also while their element is not on the page. */
  #settings: Fields | undefined;
  #watch: AnchorWatch | undefined;
  #ending = new AbortController();
  /** The knowledge center that the last answer to an event named. */
  #inAppId: string | undefined;
  #labels: Value;
  /** A new visitor gets a new knowledge center. */
  #isDue = false;
  #isShownByCommand = false;
  /** Commands of both generations cannot be mixed. The first one decides. */
  #usesFirst: boolean | undefined;
  /** The run of the request that is under way. */
  #loading: AbortSignal | undefined;
  constructor(parts: CenterParts) {
    this.#parts = parts;
    const { hub, signal } = parts.host;
    hub.on("inapp", (answer) => this.#read(fieldsOf(answer)));
    hub.on("newUser", () => {
      this.#isDue = true;
    });
    for (const name of [
      "globalContextChanged",
      "identifying",
      "sessionExpired",
    ]) {
      hub.on(name, () => {
        this.#inAppId = undefined;
      });
    }
    hub.on("hideBot", () => this.#center?.close(true));
    hub.on("engagementFinished", () => this.#center?.refresh());
    hub.on("refreshed", () => this.refresh());
    hub.on("reset", () => this.remove());
    hub.on("set", (name) => {
      if (name === "user") {
        later(signal, refreshDelay, () => this.refresh());
      }
    });
    signal.addEventListener("abort", () => this.remove(), { once: true });
    document.addEventListener(
      "GAINSIGHT_PX_OPEN_BOT",
      () => this.#center?.open(),
      { signal }
    );
    document.addEventListener(
      "GAINSIGHT_PX_OPEN_ARTICLE",
      (event) => {
        // SAFETY: The page adds the number of the article to this event.
        const { detail } =
          event as PageCenterEventMap["GAINSIGHT_PX_OPEN_ARTICLE"];
        this.#center?.openArticle(String(fieldsOf(detail).articleId));
      },
      { signal }
    );
  }
  /** What the next request says about the knowledge center on the page. */
  get id() {
    return this.#inAppId;
  }
  /** The knowledge center on the page, or the one that PX has announced. */
  get currentId() {
    return textOf(this.#settings?.kcId) || this.#inAppId;
  }
  get #isAllowed() {
    const { settings, visitor } = this.#parts.host;
    return (
      settings.is("enableTag") && settings.is("widgetEnabled") && visitor.isUser
    );
  }
  /** A request that a refusal has ended does not hold up the next one. */
  get #isLoading() {
    return this.#loading !== undefined && !this.#loading.aborted;
  }
  get #isApi() {
    return this.#parts.host.settings.text("fetchKcType") === "API";
  }
  #read({ kcConfig, kcV1Content, kcV2Content }: Fields) {
    if (!this.#parts.host.settings.is("widgetEnabled")) {
      return;
    }
    const content = kcV2Content ?? kcV1Content;
    if (isFields(kcConfig)) {
      this.#readConfig(settingsIn(kcConfig), fieldsOf(content));
    } else if (!this.#inAppId) {
      this.remove();
    }
    if (isFields(content)) {
      this.#center?.receive(content);
    } else if (!kcConfig && this.#settings) {
      this.remove();
    }
  }
  #readConfig(settings: Fields, content: Fields) {
    if (settings.invalidate === true) {
      this.remove();
      return;
    }
    const id = textOf(settings.kcId);
    this.#inAppId = id || this.#inAppId;
    const isSame =
      Boolean(id) && id === this.#center?.config.id && !this.#isDue;
    if (this.#isAllowed && !isSame && !this.#isLoading) {
      this.#mount(settings, { content });
    }
  }
  get #isChecked() {
    return this.#parts.host.settings.text("engagementChecksumFileUrl");
  }
  /** Turn an answer into content for the knowledge center on the page. */
  readonly #contentOf = (answer: Fields) => {
    const settings = this.#settings ?? {};
    if (settings.type !== "V1") {
      return answer;
    }
    const { checksums } = this.#parts.engagements;
    return this.#isChecked &&
      !trustsContent(String(settings.kcId), answer, checksums)
      ? undefined
      : firstContentOf(answer, settings);
  };
  #configOf(settings: Fields): CenterConfig {
    const read =
      settings.type === "V1"
        ? (all: Fields) => firstConfigOf(all, this.#parts.host.settings)
        : secondConfigOf;
    const config = read({
      ...settings,
      ...(this.#labels !== undefined && { labels: this.#labels }),
    });
    return {
      ...config,
      isLauncherHidden: this.#isApi && this.#usesFirst === true,
    };
  }
  /** Put a knowledge center on the page, now or when its element appears. */
  #mount(settings: Fields, origin: MountOrigin) {
    this.#takeDown();
    this.#isDue = false;
    if (settings.type === "V1") {
      const { checksums } = this.#parts.engagements;
      if (this.#isChecked && !trustsSettings(settings, checksums)) {
        this.remove();
        origin.onFailure?.();
        return;
      }
    }
    this.#settings = settings;
    if (settings.type === "V1" && !settings.enabled) {
      return;
    }
    const config = this.#configOf(settings);
    if (config.anchor) {
      this.#watchElement(config, origin);
    } else {
      this.#draw(config, origin);
    }
  }
  #draw(config: CenterConfig, origin: MountOrigin, element?: Element) {
    const { content, isByCommand = false, onFailure, onLoaded } = origin;
    this.#center = new MountedCenter(this.#parts, {
      config,
      content,
      element,
      isByCommand,
      read: this.#contentOf,
    });
    this.#watch?.loaded();
    if (content) {
      onLoaded?.();
    } else {
      this.#center.load(onLoaded, onFailure);
    }
  }
  #watchElement(config: CenterConfig, origin: MountOrigin) {
    const { anchor } = config;
    if (!anchor) {
      return;
    }
    this.#ending = new AbortController();
    let current: MountOrigin = origin;
    const events = {
      onFound: (element: Element) => {
        if (this.#center) {
          this.#center.follow(element);
        } else {
          this.#draw(config, current, element);
        }
      },
      onGone: () => this.remove(),
      onHide: () => {
        // The content of the answer is old by the time the element appears.
        current = { ...current, content: undefined };
        if (this.#center && this.#isApi) {
          this.remove();
        } else {
          this.#center?.hide();
        }
      },
      onPress: () => this.#center?.press(),
    };
    this.#watch = new AnchorWatch(
      this.#parts.host,
      anchor,
      events,
      AbortSignal.any([this.#parts.host.signal, this.#ending.signal])
    );
  }
  #takeDown() {
    this.#ending.abort();
    this.#watch = undefined;
    this.#center?.dispose();
    this.#center = undefined;
    this.#settings = undefined;
  }
  remove() {
    this.#takeDown();
    this.#inAppId = undefined;
    this.#isShownByCommand = false;
  }
  /** Ask PX for the settings of a knowledge center. */
  #fetch(
    onAnswer: (settings: Fields | undefined) => void,
    onFailure?: () => void,
    id?: string
  ) {
    const { host } = this.#parts;
    const { settings, transport, visitor } = host;
    if (!this.#isAllowed || this.#isLoading) {
      return;
    }
    this.#loading = this.#parts.host.run.signal;
    const path = this.#usesFirst
      ? `v2/kc${id ? `/${visitor.product}/${id}` : ""}`
      : "v3/kc";
    transport.send(
      `${settings.api}/${path}`,
      {
        // The older commands name the knowledge center, but no visitor.
        parameters: id
          ? {}
          : Object.fromEntries([
              ["s", visitor.sessionId],
              ["p", visitor.product],
              ...(this.#usesFirst ? [] : [["ai", visitor.id]]),
            ]),
      },
      (answer) => {
        this.#loading = undefined;
        onAnswer(
          this.#usesFirst ? { ...answer, type: "V1" } : settingsIn(answer)
        );
      },
      () => {
        this.#loading = undefined;
        this.remove();
        onFailure?.();
      }
    );
  }
  /** Take over settings that have changed, and read the content again. */
  refresh() {
    if (this.#isApi && !this.#isShownByCommand) {
      return;
    }
    this.#fetch((settings) => {
      if (!settings?.kcId) {
        return;
      }
      if (settings.invalidate === true) {
        this.remove();
        return;
      }
      const isSame =
        JSON.stringify(settings) === JSON.stringify(this.#settings);
      if (isSame && this.#center && !this.#isDue) {
        this.#center.refresh();
        return;
      }
      const isOpen =
        settings.kcId === this.#center?.config.id && this.#center.isOpen;
      this.#mount(
        { ...settings, isOpen: isOpen || settings.isOpen === true },
        { isByCommand: this.#isShownByCommand }
      );
      this.#settings = settings;
    });
  }
  /** Fetch a knowledge center because the page has asked for it. */
  #start(
    onLoaded: () => void,
    onFailure: (() => void) | undefined,
    id?: string
  ) {
    this.#fetch(
      (settings) => {
        if (settings?.kcId) {
          this.#mount(settings, { isByCommand: true, onFailure, onLoaded });
        } else if (!this.#usesFirst) {
          this.remove();
          onFailure?.();
        }
      },
      onFailure,
      id
    );
  }
  #open(onDone: Listener | undefined, onError: Listener | undefined) {
    if (!this.#settings) {
      onError?.(missing);
      return;
    }
    this.#center?.open();
    onDone?.({ kcId: this.#settings.kcId });
  }
  #close(onDone: Listener | undefined, onError: Listener | undefined) {
    if (!this.#settings) {
      onError?.(missing);
      return;
    }
    const { kcId } = this.#settings;
    this.#center?.close(true);
    onDone?.({ kcId });
  }
  #hide(onDone: Listener | undefined, onError: Listener | undefined) {
    this.#close(
      (value) => {
        this.remove();
        onDone?.({ id: fieldsOf(value).kcId });
      },
      () => {
        this.remove();
        onError?.({ message: "An error occurred, could not hide the bot." });
      }
    );
  }
  #limitLabels(labels: Value) {
    this.#labels = labels;
    this.#center?.setLabels(labels);
  }
  /** Run a `kcb` command of the page. */
  run(name: Value, options: PxArgument) {
    const onDone = callbackOf(options, "onDone");
    const onError = callbackOf(options, "onError");
    const isApi = this.#isApi;
    const details = recordOf(options);
    this.#usesFirst ??= false;
    if (this.#usesFirst && isApi) {
      return;
    }
    switch (name) {
      case "open": {
        if (isApi && !this.#isShownByCommand) {
          this.#isShownByCommand = true;
          this.#start(
            () => this.#open(onDone, onError),
            () => onError?.()
          );
        } else if (!isApi || this.#center) {
          this.#open(onDone, onError);
        }
        break;
      }
      case "close": {
        this.#close(onDone, onError);
        break;
      }
      case "show":
      case "hide": {
        if (!isApi) {
          const message = `Bot API - ${name} is only supported in API mode`;
          onError?.({ message });
        } else if (name === "hide") {
          this.#hide(onDone, onError);
        } else {
          this.#start(
            () => {
              this.#isShownByCommand = true;
              onDone?.();
            },
            () => onError?.()
          );
        }
        break;
      }
      case "showArticleById": {
        this.#center?.openArticle(String(details.articleId));
        break;
      }
      case "search": {
        if (isFields(dataOf(options))) {
          this.#limitLabels(details.labels);
        }
        break;
      }
      default:
    }
  }
  /** Run a `bot` command, which `kcb` replaces. */
  runFirst(name: Value, options: PxArgument) {
    const onDone = callbackOf(options, "onDone");
    const onError = callbackOf(options, "onError");
    if (name === "search") {
      if (isFields(dataOf(options))) {
        this.#limitLabels(recordOf(options).labels);
      }
      return;
    }
    if (!this.#isApi) {
      return;
    }
    this.#usesFirst ??= true;
    if (!this.#usesFirst) {
      return;
    }
    if (name === "show") {
      this.#open(onDone, onError);
    } else if (name === "hide") {
      this.#close(onDone, onError);
    } else if (name === "get" || name === "start") {
      this.#startFirst(name === "start", options);
    }
  }
  /** Fetch a knowledge center by its ID, or the usual one. */
  #startFirst(isOpening: boolean, options: PxArgument) {
    const { fetchDefault, id } = recordOf(options);
    const onDone = callbackOf(options, "onDone");
    const onError = callbackOf(options, "onError");
    const start = (wanted?: string) =>
      this.#start(
        () => {
          if (isOpening) {
            this.#center?.open();
          }
          onDone?.({ id: this.#settings?.kcId });
        },
        () => {
          if (wanted && fetchDefault === true) {
            start();
          } else {
            onError?.({
              code: 404,
              id: wanted,
              message: "Could not fetch knowledge center with provided id",
            });
          }
        },
        wanted
      );
    const wanted = textOf(id);
    if (wanted || fetchDefault === true) {
      start(wanted);
    }
  }
}
