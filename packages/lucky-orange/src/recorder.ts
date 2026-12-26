import { later } from "@ownside/core/client";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { isElement } from "@ownside/replay/dom";

import { createBatch } from "./batch.js";
import type { Batch } from "./batch.js";
import type { Context } from "./context.js";
import { elementText } from "./describe.js";
import type { Events } from "./events.js";
import { createId, textHash } from "./ids.js";
import type { Group, Interaction } from "./interactions.js";
import { hasChanges, mergeChanges } from "./mutations.js";
import type { Changes } from "./mutations.js";
import type { Pages } from "./pages.js";
import { createScopes } from "./scopes.js";
import type { Session } from "./session.js";
import { sizedStyle } from "./sizes.js";
import type { Tree } from "./tree.js";
import { urlParts, viewportSize } from "./viewport.js";
import { byteSize } from "./wire.js";

const mostBytes = 8_000_000;
const batchItems = 10;
const batchInterval = 3000;
const changeInterval = 200;
const mostChanges = 100;
const sizeDelay = 150;
const activities = new Set(["click", "input", "submit", "mousemove"]);

export interface FormState extends Fields {
  f: Fields;
  formName: string;
  inputId: number;
  submitted: boolean;
  url: Fields;
}
export interface RecorderParts {
  events: Events;
  pages: Pages;
  session: Session;
}

const compareHosts = ([left]: [string, unknown], [right]: [string, unknown]) =>
  // The page itself comes first.
  (left === "" ? -1 : 0) - (right === "" ? -1 : 0) ||
  Number(right) - Number(left);

/** Record the page as a tree of nodes followed by everything that happens to it. */
export const createRecorder = (
  { bus, queue, settings, signal, socket }: Context,
  { events, pages, session }: RecorderParts
) => {
  const siteId = settings.getSiteId();
  const groups = new Map<string, Batch<Fields>>();
  let bytes = 0;
  let scrollDepth: Fields | undefined;
  const forms: FormState[] = [];
  let cancelSizes: (() => void) | undefined;

  const recordingId = () => textOf(session.get("recordingId")) ?? "";
  const meta = () => ({
    bps: true,
    i: recordingId(),
    rdc: true,
    seId: session.getSessionId(),
    url: pages.getUrlHref(),
  });
  const batchOf = (key: string, group: Group) => {
    const known = groups.get(key);
    if (known) {
      return known;
    }
    const created = createBatch<Fields>({
      interval: batchInterval,
      mostItems: batchItems,
      onFlush(items) {
        queue.push(
          "recording-data",
          { [group]: items },
          { t: "r", ...meta() },
          { compressPath: group }
        );
      },
      signal,
    });
    groups.set(key, created);
    return created;
  };
  const changes = createBatch<Changes>({
    interval: changeInterval,
    mostItems: mostChanges,
    onFlush(items) {
      const byHost = new Map<string, Changes[]>();
      for (const item of items) {
        const host = String(item.rn ?? "");
        byHost.set(host, [...(byHost.get(host) ?? []), item]);
      }
      for (const [, all] of [...byHost].toSorted(compareHosts)) {
        const mounts = all.flatMap(({ c }) =>
          c.filter(({ m }) => m === "mount")
        );
        const others = all.map((item) => ({
          ...item,
          c: item.c.filter(({ m }) => m !== "mount"),
        }));
        const merged = mergeChanges(others.some(hasChanges) ? others : []);
        const host = all[0]?.rn;
        const payload = {
          a: {
            ...merged,
            c: [...mounts, ...merged.c],
            ...(host !== undefined && { rn: host }),
          },
          t: "d",
          ts: settings.getCurrentServerTime(),
        };
        bus.emit("Mutation Detected", { payload });
        batchOf("mutations", "others").push(payload);
      }
    },
    signal,
  });

  const scrambled = settings.has("site.privacy.scramble");
  const formNames = new WeakMap<Element, string>();
  /** Scrambled names are random, so each form keeps the one that it got first. */
  const nameOf = (form: Element) => {
    const name = formNames.get(form) ?? elementText(form, scrambled);
    formNames.set(form, name);
    return name;
  };
  /** The dashboard shows fields of forms that visitors leave unfinished. */
  const followForm = (field: Element, payload: Fields) => {
    const form = field.closest("form");
    const id = numberOf(payload.ni) ?? 0;
    if (!form) {
      return;
    }
    const where = fieldsOf(payload.f);
    const formName = nameOf(form);
    const known = forms.find((item) => item.formName === formName);
    if (!known) {
      forms.push({
        f: { q: where.q },
        formName,
        inputId: id,
        submitted: false,
        url: { path: location.pathname },
      });
    } else if (id > known.inputId) {
      known.inputId = id;
      known.f = where;
    }
  };
  const followScroll = (event: Interaction["event"], payload: Fields) => {
    const target = event && "target" in event ? event.target : undefined;
    const height =
      target instanceof Document ? target.documentElement.scrollHeight : null;
    const deepest = numberOf(scrollDepth?.scrollTop);
    if (deepest === undefined || (numberOf(payload.st) ?? 0) > deepest) {
      scrollDepth = {
        pageId: pages.getPageId(),
        scrollHeight: height,
        scrollTop: payload.st,
      };
    }
  };

  const onEmpty = (name: string) => {
    if (signal.aborted) {
      return;
    }
    if (activities.has(name)) {
      session.touch();
    }
    bus.emit("Interaction Empty", null);
  };
  const onInteraction = (interaction: Interaction) => {
    const { event, group, name, target, type } = interaction;
    if (signal.aborted) {
      return;
    }
    if (activities.has(name)) {
      session.touch();
    }
    const payload: Fields = {
      ...interaction.payload,
      t: type,
      ts: settings.getCurrentServerTime(),
    };
    if (group) {
      batchOf(group, group).push(payload);
    }
    // A frame passes on only the type of an event, not the element.
    const isLocal = event instanceof Event;
    switch (name) {
      case "click": {
        events.track("Element Clicked", payload);
        break;
      }
      case "submit": {
        if (!isLocal || !target) {
          return;
        }
        const formName = nameOf(target);
        for (const form of forms) {
          form.submitted ||= form.formName === formName;
        }
        events.track("Form Submitted", payload);
        break;
      }
      case "focus": {
        if (!isLocal || !target) {
          return;
        }
        followForm(target, payload);
        break;
      }
      case "scroll": {
        followScroll(event, payload);
        break;
      }
      default:
    }
    bus.emit("Interaction Detected", { ...interaction, payload });
  };
  const scopes = createScopes({
    onChanges: (item) => changes.push(item),
    onEmpty,
    onInteraction,
    recordingId,
    scrambled,
    signal,
  });
  /** Custom elements are recorded with their size, which a new window size changes. */
  const updateSizes = () => {
    const resized: Changes["a"] = [];
    const visit = (node: Node) => {
      if (!isElement(node)) {
        return;
      }
      const id = scopes.main.idOf(node);
      const style = sizedStyle(node);
      if (id !== undefined && style !== undefined) {
        resized.push({ a: { style }, i: id });
      }
      for (const child of [
        ...node.childNodes,
        ...(node.shadowRoot?.childNodes ?? []),
      ]) {
        visit(child);
      }
    };
    visit(document.body);
    if (resized.length > 0) {
      changes.push({ a: resized, c: [], t: [] });
    }
  };

  bus.on("Interaction Detected", ({ name }) => {
    if (name === "resize") {
      cancelSizes?.();
      cancelSizes = later(signal, sizeDelay, updateSizes);
    }
  });

  const getTree = () => scopes.main.whole();
  /** The server keeps equal trees only once. */
  const saveTree = async (tree: ReturnType<Tree["whole"]>, hash: Fields) => {
    const about = {
      b: document.baseURI,
      gcs: true,
      hash,
      store: true,
      type: "d",
      ...meta(),
    };
    let isKnown = false;
    try {
      const { status } = await socket.send("exists", {
        hash: hash.hash,
        k: settings.get("site.endpointKey"),
        siteId,
        type: hash.type,
      });
      isKnown = status === 200;
    } catch {
      // Sending a tree twice does no harm.
    }
    queue.push("recording-data", isKnown ? null : tree, about, {
      immediately: true,
    });
  };
  const stop = () => {
    cancelSizes?.();
    scopes.stopChanges();
  };
  const start = () => {
    if (signal.aborted) {
      return;
    }
    const id = createId(siteId, settings.getCurrentServerTime());
    session.set("recordingId", id);
    bytes = 0;
    scopes.stopChanges();
    const tree = getTree();
    const text = JSON.stringify(tree);
    const domHash = {
      hash: `${siteId}-${textHash(text)}`,
      type: "stringHash",
    };
    void saveTree(tree, domHash);
    scopes.start();
    const about = {
      bps: true,
      cv: 1,
      device: { deviceType: settings.get("visitor.device.type") },
      domHash,
      screen: { viewport: viewportSize() },
      size: { dom: byteSize(text), other: 0 },
      tabId: pages.getTabId(),
      url: urlParts(),
    };
    events.track("Recording Started", about, { id });
    bus.emit("Recording Started", about);
  };

  bus.on(
    "Page Viewed",
    ({ changeType }) => {
      events.track("Page Exited", {
        pagesPerSession: session.get("pageOrder"),
        ...(scrollDepth && { scrollDepth }),
      });
      scrollDepth = undefined;
      if (changeType === "new") {
        start();
      }
    },
    { immediate: true }
  );
  bus.on("Session Expired", stop);
  bus.on("Queue Pushed", (item) => {
    bytes += byteSize(JSON.stringify(item));
    if (bytes > mostBytes) {
      stop();
      start();
    }
  });
  return {
    async flush() {
      await changes.settle();
      await Promise.all([...groups.values()].map((batch) => batch.settle()));
    },
    getFormInteractions: () => forms,
    getScrollDepth: () => scrollDepth,
    getTree,
    setScrollDepth(value: Fields | undefined) {
      scrollDepth = value;
    },
    start,
    stop(everything = true) {
      stop();
      if (everything) {
        scopes.stop();
      }
    },
  };
};
export type Recorder = ReturnType<typeof createRecorder>;
