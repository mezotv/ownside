import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { parseFields } from "@ownside/core/values";

import type { QueueSettings } from "./data.js";

const key = "klaviyoFormSetting";
/** Forms that qualify together get a moment to line up by priority. */
const gathering = 30;

const read = () => parseFields(readStorage("sessionStorage", key)) ?? {};
const save = (change: Fields) =>
  writeStorage("sessionStorage", key, JSON.stringify({ ...read(), ...change }));

interface Entry {
  priority: number;
  show: () => boolean;
}

/** Shows one form at a time when the account asks for that. */
export class FormQueue {
  private cancel: (() => void) | undefined;
  private isShowing = false;
  private readonly settings: QueueSettings;
  private readonly signal: AbortSignal;
  private waiting: Entry[] = [];

  constructor(signal: AbortSignal, settings: QueueSettings) {
    this.signal = signal;
    this.settings = settings;
  }

  /** The function returns false when its form cannot open any more. */
  add(priority: number, show: () => boolean) {
    const { enabled, perSession } = this.settings;
    if (!enabled) {
      show();
      return;
    }
    if (perSession && read().dontShowForms === true) {
      return;
    }
    this.waiting.push({ priority, show });
    this.plan();
  }

  /** A form went away. The next one waits as long as the account says. */
  release() {
    const { delay, enabled, perSession } = this.settings;
    if (!enabled || !this.isShowing) {
      return;
    }
    this.isShowing = false;
    if (!perSession) {
      save({ showNextFormTimestamp: String(Date.now() + delay) });
      this.plan();
    }
  }

  /** Forget the forms of the previous page. */
  clear() {
    this.waiting = [];
    this.cancel?.();
    this.cancel = undefined;
  }

  private plan() {
    if (this.isShowing || this.cancel || this.waiting.length === 0) {
      return;
    }
    const start = Number(read().showNextFormTimestamp) || 0;
    this.cancel = later(
      this.signal,
      Math.max(gathering, start - Date.now()),
      () => {
        this.cancel = undefined;
        this.showNext();
      }
    );
  }

  private showNext() {
    this.waiting.sort((one, other) => other.priority - one.priority);
    const next = this.waiting.shift();
    if (!next) {
      return;
    }
    this.isShowing = next.show();
    if (!this.isShowing) {
      this.plan();
    } else if (this.settings.perSession) {
      this.waiting = [];
      save({ dontShowForms: true });
    }
  }
}
