import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isNumber, listOf, parseValue } from "@ownside/core/values";

import { readReply } from "../replies.js";
import { camelize, idOf } from "./data.js";
import { createPreviewBar } from "./preview-bar.js";
import type { PreviewBar, PreviewState } from "./preview-bar.js";

const mark = "#klaviyo-forms-preview=";
const tokenFormat = /^[\w-]{43}$/u;
const keyOf = (company: string) => `klaviyo-forms-preview:${company}`;

/** The address that opened the page, in case the page already changed it. */
const readFirstHash = () => {
  try {
    const [entry] = performance.getEntriesByType("navigation");
    return entry ? new URL(entry.name).hash : "";
  } catch {
    return "";
  }
};

/** Take the token of a preview out of the address. It then lasts for this tab. */
export const takePreviewToken = (company: string) => {
  const isInAddress = location.hash.startsWith(mark);
  const hash = isInAddress ? location.hash : readFirstHash();
  const given = hash.slice(mark.length);
  if (hash.startsWith(mark) && tokenFormat.test(given)) {
    if (isInAddress) {
      const [address] = location.href.split("#");
      history.replaceState(history.state, "", address);
    }
    writeStorage("sessionStorage", keyOf(company), given);
    return given;
  }
  const stored = readStorage("sessionStorage", keyOf(company));
  return stored && tokenFormat.test(stored) ? stored : undefined;
};
const dropPreviewToken = (company: string) =>
  writeStorage("sessionStorage", keyOf(company), null);

const interval = 4000;
const longestPause = 60_000;
const patience = 10_000;
const gone = 404;

/** A draft with the version to show. */
export interface Draft {
  reply: Fields;
  version: Fields;
}
export interface PreviewOptions {
  company: string;
  /** Show the draft. Resolves to false while an embedded form has no place. */
  draw: (draft: Draft) => Promise<boolean>;
  /** Take the draft off the page. */
  hide: () => void;
  /** Fill places that the page added since. */
  refresh: () => void;
  signal: AbortSignal;
  token: string;
}

const readVersions = (reply: Fields) => {
  const forms = listOf(reply.fullForms).map(fieldsOf);
  const [form = {}] = forms;
  const versions = listOf(form.liveFormVersions).map(fieldsOf);
  if (
    forms.length !== 1 ||
    versions.length === 0 ||
    !versions.every(({ formVersionId }) => isNumber(formVersionId))
  ) {
    throw new Error("The reply holds no draft");
  }
  return { preferred: idOf(form.previewFormVersionId), versions };
};

/** Shows the saved draft of a form, and follows the changes of its author. */
export class Preview {
  private readonly bar: PreviewBar;
  private cancel: (() => void) | undefined;
  private chosen = "";
  private drawn = "";
  private failures = 0;
  private isBusy = false;
  private isExpired = false;
  private isWanted = false;
  private readonly options: PreviewOptions;

  constructor(options: PreviewOptions) {
    const { company, signal } = options;
    this.options = options;
    this.bar = createPreviewBar({
      onExit: () => {
        dropPreviewToken(company);
        location.reload();
      },
      onOpen: () => this.drawAgain(),
      onSelect: (versionId) => {
        this.chosen = versionId;
        this.drawAgain();
      },
      signal,
    });
    document.addEventListener("visibilitychange", () => this.refresh(), {
      signal,
    });
  }

  /** Tell the bar that the visitor closed the form. */
  setClosed() {
    this.bar.setOpen(false);
  }

  private refresh() {
    void this.load();
  }

  private drawAgain() {
    this.isWanted = true;
    this.refresh();
  }

  async load() {
    const { signal } = this.options;
    if (signal.aborted || this.isBusy || this.isExpired || document.hidden) {
      return;
    }
    this.cancel?.();
    this.isBusy = true;
    let pause = interval;
    let state: PreviewState = "failed";
    if (this.isWanted) {
      this.isWanted = false;
      this.drawn = "";
    }
    try {
      state = await this.update();
      this.failures = 0;
    } catch {
      pause = Math.min(interval * 2 ** this.failures, longestPause);
      this.failures += 1;
    }
    this.isBusy = false;
    if (signal.aborted) {
      return;
    }
    this.bar.setState(state);
    if (this.isWanted) {
      void this.load();
    } else {
      this.cancel = later(signal, pause, () => this.refresh());
    }
  }

  private async request() {
    const { company, signal, token } = this.options;
    return await fetch(
      `https://a.klaviyo.com/forms/api/v1/onsite-draft-preview?company_id=${company}`,
      {
        cache: "no-store",
        credentials: "omit",
        headers: { "X-Klaviyo-Forms-Preview-Token": token },
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([signal, AbortSignal.timeout(patience)]),
      }
    );
  }

  private async update(): Promise<PreviewState> {
    const { company, draw, hide, refresh } = this.options;
    const response = await this.request();
    if (response.status === gone) {
      this.isExpired = true;
      dropPreviewToken(company);
      hide();
      this.bar.setOpen(false);
      return "expired";
    }
    if (!response.ok) {
      throw new Error("The draft is not available");
    }
    const text = await readReply(response);
    const reply = fieldsOf(camelize(parseValue(text)));
    const { preferred, versions } = readVersions(reply);
    const find = (id: string) =>
      versions.find(({ formVersionId }) => idOf(formVersionId) === id);
    const [first = {}] = versions;
    const version = find(this.chosen) ?? find(preferred) ?? first;
    this.bar.setVersions(
      versions.map(({ formVersionId }) => idOf(formVersionId)),
      idOf(version.formVersionId)
    );
    if (text === this.drawn) {
      refresh();
      return "active";
    }
    this.bar.setOpen(true);
    if (!(await draw({ reply, version }))) {
      this.bar.setOpen(false);
      return "waiting";
    }
    this.drawn = text;
    return "active";
  }
}
