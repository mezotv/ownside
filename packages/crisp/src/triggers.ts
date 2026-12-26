import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import { matchesPage } from "./page-rules.js";
import { readStamp, writeStamp } from "./stamps.js";

export interface TriggerHost {
  scope: Scope;
  websiteId: string;
  domain: string;
  country?: string;
  hasMessages: () => boolean;
  isAvailable: () => boolean;
  isInvisible: () => boolean;
  isMobile: () => boolean;
  locale: () => string;
  /** Store the list of fired triggers, then run the callback. */
  remember: (identifiers: string[], done: () => void) => void;
  onFired: (identifier: string, name: Value) => void;
  onMessage: (text: string, fingerprint: number, asWebsite: boolean) => void;
  onOpen: () => void;
  onQuickReplies: (choices: string[]) => void;
  onSound: () => void;
}

const isOn = (group: Value, name: string) =>
  fieldsOf(fieldsOf(group)[name]).enabled === true;
const settingsOf = (group: Value, name: string) =>
  fieldsOf(fieldsOf(fieldsOf(group)[name]).settings);
const textList = (value: Value) =>
  listOf(value).flatMap((item) => textOf(item) ?? []);

/** The 32-bit text hash that gives every trigger message a fixed ID. */
const hashText = (text: string) => {
  let hash = 0;
  for (const letter of text.split("")) {
    // The second multiplication wraps to a signed 32-bit value.
    hash = Math.imul(Math.imul(hash, 31) + (letter.codePointAt(0) ?? 0), 1);
  }
  return hash;
};

const hasParameter = (parameters: Fields) => {
  const present = new Map(
    location.search
      .slice(1)
      .split("&")
      .map((pair) => {
        const [name = "", value = ""] = pair.split("=");
        try {
          return [name.toLowerCase(), decodeURIComponent(value).toLowerCase()];
        } catch {
          return [name.toLowerCase(), value.toLowerCase()];
        }
      })
  );
  return Object.entries(parameters).some(
    ([name, value]) =>
      present.get(name.toLowerCase()) === String(value ?? "").toLowerCase()
  );
};

const visitExpiry = 1_800_000;
const countVisit = (websiteId: string) => {
  const path = ["trigger", websiteId, "visit"];
  const last = Number(readStamp(...path, "last") ?? 0);
  const count = Number(readStamp(...path, "count") ?? 0);
  if (!last || !(count > 0) || Date.now() - last >= visitExpiry) {
    writeStamp(String((count || 0) + 1), ...path, "count");
  }
  writeStamp(String(Date.now()), ...path, "last");
};

const onParameter = (events: Value) =>
  hasParameter(fieldsOf(settingsOf(events, "url_parameter").parameters));

/** Run the automated messages that the website owner configured. */
export const createTriggers = (host: TriggerHost, settings: Fields) => {
  const triggers = Object.entries(fieldsOf(settings.triggers)).flatMap(
    ([id, trigger]) => (isFields(trigger) ? [{ id, trigger }] : [])
  );
  const { scope, websiteId } = host;
  const enabled = triggers.filter(({ trigger }) => trigger.enabled === true);
  const processed = new Set<string>();
  let leaving: (() => void) | undefined;

  const quickReplies = (choices: Fields) =>
    host.onQuickReplies(textList(choices[host.locale()] ?? choices.default));
  const isProcessed = (id: string) =>
    processed.has(id) || readStamp("trigger", websiteId, "status", id) === "1";

  const allowed = (trigger: Fields) => {
    const { behaviors, platforms } = trigger;
    const platform = host.isMobile() ? "mobile" : "desktop";
    if (
      host.isInvisible() ||
      fieldsOf(fieldsOf(platforms)[platform]).enabled === false
    ) {
      return false;
    }
    if (isOn(behaviors, "if_website_online") && !host.isAvailable()) {
      return false;
    }
    if (
      isOn(behaviors, "if_first_visit") &&
      readStamp("trigger", websiteId, "visit", "count") !== "1"
    ) {
      return false;
    }
    if (isOn(behaviors, "if_trigger_sole") && host.hasMessages()) {
      return false;
    }
    return (
      !isOn(behaviors, "if_countries") ||
      (host.country !== undefined &&
        host.country in settingsOf(behaviors, "if_countries"))
    );
  };

  const act = (id: string, trigger: Fields, presetOnly: boolean) => {
    const { actions } = trigger;
    let acted = false;
    if (isOn(actions, "preset")) {
      quickReplies(settingsOf(actions, "preset"));
      acted = true;
    }
    if (presetOnly) {
      return acted;
    }
    if (isOn(actions, "message")) {
      const texts = settingsOf(actions, "message");
      const text = textOf(texts[host.locale()]) || textOf(texts.default);
      if (text?.trim()) {
        host.onMessage(
          text.trim(),
          hashText(`trigger/${id}`),
          isOn(trigger.behaviors, "show_as_website")
        );
      }
      acted = true;
    }
    if (isOn(actions, "open")) {
      host.onOpen();
      acted = true;
    }
    if (isOn(actions, "sound")) {
      host.onSound();
      acted = true;
    }
    return acted;
  };
  const fire = (id: string, trigger: Fields) => {
    if (!allowed(trigger)) {
      return;
    }
    if (isProcessed(id)) {
      act(id, trigger, true);
      return;
    }
    host.remember([...processed, id], () => {
      if (allowed(trigger) && act(id, trigger, false)) {
        host.onFired(id, trigger.name);
      }
    });
  };
  const schedule = (id: string, trigger: Fields) => {
    const after = numberOf(settingsOf(trigger.events, "delay").after) ?? 0;
    const delay =
      isOn(trigger.events, "delay") && after > 0 ? after * 1000 : 100;
    return scope.timeout(() => fire(id, trigger), delay);
  };

  const onPage = (events: Value) => {
    const urls = textList(settingsOf(events, "page").urls);
    return urls.length > 0 && matchesPage(location.href, urls, host.domain);
  };

  const watchLeave = (id: string, trigger: Fields) => {
    const { events } = trigger;
    if (isOn(events, "page") && !onPage(events)) {
      return;
    }
    if (isOn(events, "url_parameter") && !onParameter(events)) {
      return;
    }
    let inside = false;
    let cancel: (() => void) | undefined;
    const release = [
      scope.listen(window, "mouseout", (event) => {
        if (inside && !event.relatedTarget && event.clientY <= 10) {
          inside = false;
          cancel ??= schedule(id, trigger);
        }
      }),
      scope.listen(window, "mouseover", () => {
        inside = true;
        cancel?.();
        cancel = undefined;
      }),
    ];
    // Only the last trigger that waits for the mouse to leave stays active.
    leaving?.();
    leaving = () => {
      for (const stop of release) {
        stop();
      }
    };
  };

  const links = new Map<string, () => void>();
  const start = () => {
    for (const { id, trigger } of enabled) {
      const { events } = trigger;
      const leave = isOn(events, "leave");
      const names = Object.keys(fieldsOf(events)).filter((name) =>
        isOn(events, name)
      );
      const after = numberOf(settingsOf(events, "delay").after) ?? 0;
      if (names.length === 1 && names[0] === "delay" && after > 0) {
        schedule(id, trigger);
      }
      if (leave) {
        watchLeave(id, trigger);
      } else {
        if (isOn(events, "page") && onPage(events)) {
          schedule(id, trigger);
        }
        if (isOn(events, "url_parameter") && onParameter(events)) {
          schedule(id, trigger);
        }
      }
      const ids = textList(settingsOf(events, "link").ids);
      if (isOn(events, "link") && ids.length) {
        links.clear();
        for (const target of ids) {
          links.set(target, () => schedule(id, trigger));
        }
      }
    }
    if (
      enabled.some(
        ({ trigger }) =>
          fieldsOf(trigger.events) &&
          Object.keys(fieldsOf(trigger.events)).length
      )
    ) {
      countVisit(websiteId);
    }
  };
  scope.listen(document, "click", ({ target }) => {
    if (!(target instanceof HTMLAnchorElement)) {
      return;
    }
    for (const [selector, run] of links) {
      let matched: boolean = target.id === selector;
      try {
        matched ||= target.matches(selector);
      } catch {
        // An ID may not be a valid selector.
      }
      if (matched) {
        run();
        return;
      }
    }
  });

  return {
    markProcessed(ids: Value) {
      for (const id of textList(ids)) {
        processed.add(id);
        writeStamp("1", "trigger", websiteId, "status", id);
      }
    },
    /** Pages rules apply again after a navigation without a page load. */
    navigate() {
      for (const { id, trigger } of enabled) {
        const { events } = trigger;
        if (isOn(events, "page") && !isOn(events, "leave") && onPage(events)) {
          schedule(id, trigger);
        }
      }
    },
    run(id: string) {
      const found = enabled.find((item) => item.id === id);
      if (found) {
        fire(id, found.trigger);
      }
      return found !== undefined;
    },
    start() {
      const preset = fieldsOf(fieldsOf(settings.defaults).preset);
      quickReplies(preset);
      start();
    },
    userData(name: string, value: Value) {
      const text = String(value ?? "");
      for (const { id, trigger } of enabled) {
        const points = fieldsOf(settingsOf(trigger.events, "user_data").points);
        if (
          isOn(trigger.events, "user_data") &&
          text &&
          name in points &&
          String(points[name]) === text
        ) {
          schedule(id, trigger);
        }
      }
    },
    userEvent(name: string) {
      for (const { id, trigger } of enabled) {
        const { texts } = settingsOf(trigger.events, "user_event");
        if (
          isOn(trigger.events, "user_event") &&
          textList(texts).includes(name)
        ) {
          schedule(id, trigger);
        }
      }
    },
  };
};

export type Triggers = ReturnType<typeof createTriggers>;
