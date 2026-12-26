import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Bundle } from "./bundle-builder.js";
import type { PageIds } from "./server.js";

/** Bundles of a page view that were not delivered yet. */
export interface SavedPage {
  bundles: Bundle[];
  ids: PageIds;
  /** When the last bundle was sent or saved. */
  savedAt: number;
  startedAt: number;
  recorder: string;
  previous: number | undefined;
}

const numberAt = (key: string) => Number(/\d+$/u.exec(key)?.[0] ?? 0);

const storedKeys = (prefix: string) => {
  try {
    return Object.keys(globalThis.localStorage)
      .filter(
        (key) =>
          key.startsWith(`${prefix}:`) &&
          /^\d+$/u.test(key.slice(prefix.length + 1))
      )
      .toSorted((left, right) => numberAt(left) - numberAt(right));
  } catch {
    return [];
  }
};

/** Remove what every account kept or could not send. */
export const removePages = () => {
  try {
    for (const key of Object.keys(globalThis.localStorage)) {
      if (/^_fs_(?:songs|bundle:[\w-]+):\d+$/u.test(key)) {
        writeStorage("localStorage", key, null);
      }
    }
  } catch {
    // The browser may deny access to storage.
  }
};

const writePage = ({
  bundles,
  ids,
  previous,
  recorder,
  savedAt,
  startedAt,
}: SavedPage): Fields => ({
  Bundles: bundles.map(({ body, seq }) => [
    seq,
    { data: body, type: "string" },
    body.length,
  ]),
  IsNewSession: ids.isNewSession,
  LastBundleTime: savedAt,
  OrgId: ids.organization,
  PageId: ids.pageId,
  PageStartTime: startedAt,
  RecHost: recorder,
  ServerBundleTime: previous ?? 0,
  ServerPageStart: ids.pageStart,
  SessionId: ids.sessionId,
  UserId: ids.userId,
  Version: ids.version,
});

/** Entries that wait for the visitor to stay name their fields differently and have fewer. */
const shorten = ({
  PageStartTime: _started,
  RecHost: _recorder,
  ...fields
}: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      `${name.charAt(0).toLowerCase()}${name.slice(1)}`,
      value,
    ])
  );
const restoreNames = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [
      `${name.charAt(0).toUpperCase()}${name.slice(1)}`,
      value,
    ])
  );

/** Early versions saved the events themselves instead of the text of a bundle. */
const readBundle = (value: Value): Bundle | undefined => {
  const [seq, content] = listOf(value);
  const body = textOf(fieldsOf(content).data);
  if (body !== undefined) {
    return { body, seq: numberOf(seq) ?? 1 };
  }
  const early = numberOf(fieldsOf(value).Seq);
  return early === undefined
    ? undefined
    : { body: JSON.stringify(value), seq: early };
};

export const readPage = (text: string | null): SavedPage | undefined => {
  const saved = parseFields(text);
  const fields = saved && restoreNames(saved);
  const { OrgId, PageId, RecHost, SessionId, UserId } = fields ?? {};
  if (
    !fields ||
    !isText(OrgId) ||
    !isText(PageId) ||
    !isText(SessionId) ||
    !isText(UserId)
  ) {
    return undefined;
  }
  return {
    bundles: listOf(fields.Bundles)
      .map(readBundle)
      .filter((bundle) => bundle !== undefined),
    ids: {
      isNewSession: fields.IsNewSession === true,
      organization: OrgId,
      pageId: PageId,
      pageStart: numberOf(fields.ServerPageStart),
      sessionId: SessionId,
      userId: UserId,
      version: textOf(fields.Version),
    },
    previous: numberOf(fields.ServerBundleTime),
    recorder: textOf(RecHost) ?? "",
    savedAt: numberOf(fields.LastBundleTime) ?? 0,
    startedAt: numberOf(fields.PageStartTime) ?? 0,
  };
};

export interface PageStoreOptions {
  /** Save entries in the form of those that wait for the visitor to stay. */
  isShort?: boolean;
  limit?: number;
}

/** Numbered entries in the storage of the site. */
export class PageStore {
  readonly #isShort: boolean;
  readonly #limit: number;
  readonly #prefix: string;

  constructor(
    prefix: string,
    { isShort = false, limit = Number.POSITIVE_INFINITY }: PageStoreOptions = {}
  ) {
    this.#isShort = isShort;
    this.#prefix = prefix;
    this.#limit = limit;
  }

  save(page: SavedPage) {
    const keys = storedKeys(this.#prefix);
    const fields = writePage(page);
    const text = JSON.stringify(this.#isShort ? shorten(fields) : fields);
    let size = text.length;
    for (const key of keys) {
      size += readStorage("localStorage", key)?.length ?? 0;
    }
    const next = numberAt(keys.at(-1) ?? "") + 1;
    return (
      size <= this.#limit &&
      writeStorage("localStorage", `${this.#prefix}:${next}`, text)
    );
  }

  /** Remove the entries and return those that can be read. */
  take(accepts: (page: SavedPage) => boolean = () => true) {
    const pages: SavedPage[] = [];
    for (const key of storedKeys(this.#prefix)) {
      const page = readPage(readStorage("localStorage", key));
      writeStorage("localStorage", key, null);
      if (page && accepts(page)) {
        pages.push(page);
      }
    }
    return pages;
  }
}
