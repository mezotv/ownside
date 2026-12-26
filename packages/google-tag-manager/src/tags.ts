import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";

import type { ConsentTracker } from "./consent.js";
import { constantOf } from "./container.js";
import type { ContainerVersion, ExportedTag } from "./container.js";
import { googleTags } from "./google-tags.js";
import type { ContainerCommands } from "./google-tags.js";
import { buildMarkup, parseMarkup } from "./markup.js";
import type { Markup } from "./markup.js";
import type { Model, Moment } from "./model.js";
import { rawText, resolveParameter, resolveSettings } from "./parameters.js";
import type { ReadVariable } from "./parameters.js";
import { givenText, isTrue, listOf, ownOf } from "./values.js";
import type { LayerRecord } from "./values.js";

export interface TagContext {
  /** The event that fired the tag. */
  event: string;
  eventId: number;
  /** Read a variable of the container. */
  read: ReadVariable;
  /** The settings of the tag, with its variables filled in. */
  settings: LayerRecord;
  /** Aborts when consent is withdrawn or the client is disposed. */
  signal: AbortSignal;
}
type Outcome = PromiseLike<boolean | undefined> | boolean | undefined;
/**
 * Does the work of a tag that exists only as code. The tag fails when the hook
 * throws, rejects or gives false.
 */
export type TagHook = (context: TagContext) => Outcome;

export interface TagReport {
  executionTime?: number;
  id: number;
  status: "failure" | "success" | "timeout";
}
export interface TagEvent {
  id: number;
  moment: Moment;
  name: string;
  /** Read a variable for this event. */
  read: ReadVariable;
  /** Called with every tag that ran, once the last one is done. */
  settle: (tags: TagReport[]) => void;
  timeout?: number;
}

export interface TagsContext {
  commands: ContainerCommands | undefined;
  consent: ConsentTracker;
  hooks: Record<string, TagHook | undefined>;
  isAllowed: (type: string) => boolean;
  model: Model;
  signal: AbortSignal;
}

const bodyDelay = 200;
/**
 * Add the nodes of a tag to the page for as long as the container runs. The answer
 * waits for the body and tells whether they are there.
 */
const insert = (
  nodes: DocumentFragment,
  signal: AbortSignal,
  isPermitted: () => boolean
): Outcome => {
  // The visitor can refuse while the tag waits for the body.
  if (signal.aborted || !isPermitted()) {
    return false;
  }
  if (!document.body) {
    const { promise, resolve } = Promise.withResolvers<boolean | undefined>();
    const settled = new AbortController();
    signal.addEventListener("abort", () => resolve(false), {
      signal: settled.signal,
    });
    later(signal, bodyDelay, () => {
      settled.abort();
      resolve(insert(nodes, signal, isPermitted));
    });
    return promise;
  }
  const added = [...nodes.childNodes];
  document.body.append(nodes);
  signal.addEventListener(
    "abort",
    () => {
      for (const node of added) {
        // A field named "remove" hides the method of its form.
        memberOf(node, "remove").call(node);
      }
    },
    { once: true }
  );
  return true;
};

const parsed = new WeakMap<ExportedTag, Markup>();
/** Parse the markup of a tag once, so that the nodes on the page are the checked ones. */
const markupOf = (tag: ExportedTag) => {
  const markup = parsed.get(tag) ?? parseMarkup(rawText(tag.parameter, "html"));
  parsed.set(tag, markup);
  return markup;
};

/** Whether a container's tag needs a hook because it is written as code. */
export const needsHook = (tag: ExportedTag) => {
  const { type = "" } = tag;
  return type === "html"
    ? markupOf(tag).hasCode
    : type !== "img" && !googleTags.has(type);
};

const isScheduled = ({ scheduleEndMs, scheduleStartMs }: ExportedTag) => {
  const now = Date.now();
  return (
    now >= Number(scheduleStartMs ?? 0) &&
    now <= Number(scheduleEndMs ?? Number.POSITIVE_INFINITY)
  );
};

/** The tags that run after a tag, by how it went. */
const followersOf = (
  { teardownTag = [] }: ExportedTag,
  isSuccessful: boolean
) =>
  teardownTag
    .filter(
      ({ stopTeardownOnFailure }) => isSuccessful || !stopTeardownOnFailure
    )
    .map(({ tagName }) => tagName ?? "");

/** A tag that has started. Others that need it wait for the same result. */
interface Attempt {
  isSuccessful?: boolean;
  readonly waiting: ((isSuccessful: boolean) => void)[];
}
type Attempts = Map<ExportedTag, Attempt>;

const priorityOf = ({ priority }: ExportedTag, read: ReadVariable) =>
  Number(priority ? resolveParameter(priority, read) : 0) || 0;

/** Run the tags of a container in the order of their priority. */
export const createTags = (version: ContainerVersion, context: TagsContext) => {
  const { commands, consent, hooks, isAllowed, model, signal } = context;
  const tags = version.tag ?? [];
  const byName = new Map(tags.map((tag) => [tag.name ?? "", tag]));
  const loaded: Attempts = new Map();

  const hasConsent = ({ consentSettings }: ExportedTag, read: ReadVariable) => {
    if (constantOf(consentSettings?.consentStatus) !== "NEEDED") {
      return true;
    }
    const required = consentSettings?.consentType;
    return listOf(required && resolveParameter(required, read)).every((name) =>
      consent.isGranted(givenText(name))
    );
  };
  const execute = (tag: ExportedTag, event: TagEvent): Outcome => {
    const { name = "", parameter, type = "" } = tag;
    const { moment, read } = event;
    const hook = ownOf(hooks, name);
    if (isCallable(hook)) {
      return hook({
        event: event.name,
        eventId: event.id,
        read,
        settings: resolveSettings(parameter, read),
        signal,
      });
    }
    const google = googleTags.get(type);
    if (google) {
      consent.accessed();
      return commands
        ? google(resolveSettings(parameter, read), { commands, model, moment })
        : false;
    }
    if (needsHook(tag)) {
      return false;
    }
    if (type === "html") {
      return insert(buildMarkup(markupOf(tag), read), signal, () =>
        hasConsent(tag, read)
      );
    }
    const { cacheBusterQueryParam, url, useCacheBuster } = resolveSettings(
      parameter,
      read
    );
    const address = new URL(givenText(url), document.baseURI);
    if (isTrue(useCacheBuster)) {
      address.searchParams.set(
        givenText(cacheBusterQueryParam) || "gtmcb",
        String(Math.floor(Math.random() * 2_147_483_647))
      );
    }
    if (!/^https?:$/u.test(address.protocol)) {
      return false;
    }
    const image = new Image(1, 1);
    image.src = address.href;
    return true;
  };

  /** Run everything that one event has fired. The answer tells whether any tag ran. */
  const run = (fired: ReadonlySet<string>, event: TagEvent) => {
    const reports: TagReport[] = [];
    const ran: Attempts = new Map();
    const { read } = event;
    let pending = 1;
    let isSettled = false;
    const settle = () => {
      if (!isSettled) {
        isSettled = true;
        event.settle(reports.map((report) => ({ ...report })));
      }
    };
    const release = () => {
      pending -= 1;
      if (pending === 0) {
        setTimeout(settle, 0);
      }
    };
    /** Do the work of a tag and tell how it went. */
    const perform = (
      tag: ExportedTag,
      done: (isSuccessful: boolean) => void
    ) => {
      const report: TagReport = {
        id: Number(tag.tagId ?? 0),
        status: "timeout",
      };
      reports.push(report);
      const begun = performance.now();
      pending += 1;
      const finish = (isSuccessful: boolean) => {
        report.status = isSuccessful ? "success" : "failure";
        report.executionTime = Math.round(performance.now() - begun);
        done(isSuccessful);
      };
      const wait = async (work: PromiseLike<boolean | undefined>) => {
        let isDone = false;
        try {
          isDone = (await work) !== false;
        } catch {
          // A tag whose work is rejected has failed.
        }
        finish(isDone);
      };
      let isSuccessful = false;
      try {
        const outcome = execute(tag, event) ?? true;
        if (outcome !== true && outcome !== false) {
          // Any object with a "then" method counts, not only promises of this page.
          void wait(outcome);
          return;
        }
        isSuccessful = outcome;
      } catch {
        // A tag that throws has failed.
      }
      finish(isSuccessful);
    };
    /** Run a tag with the tags before and after it. */
    const start = (
      tag: ExportedTag | undefined,
      chain: readonly ExportedTag[],
      done: (isSuccessful: boolean) => void
    ) => {
      const { paused, setupTag = [], tagFiringOption, type = "" } = tag ?? {};
      if (
        !tag ||
        signal.aborted ||
        chain.includes(tag) ||
        paused ||
        !isScheduled(tag) ||
        !isAllowed(type) ||
        !hasConsent(tag, read)
      ) {
        done(false);
        return;
      }
      const option = constantOf(tagFiringOption);
      const limited = option === "ONCE_PER_LOAD" ? loaded : ran;
      const attempts = option === "UNLIMITED" ? undefined : limited;
      const known = attempts?.get(tag);
      if (known?.isSuccessful !== undefined) {
        done(known.isSuccessful);
        return;
      }
      if (known) {
        // An earlier event may have started the tag, so this one has to wait as well.
        pending += 1;
        known.waiting.push((isSuccessful) => {
          done(isSuccessful);
          release();
        });
        return;
      }
      const attempt: Attempt = { waiting: [] };
      attempts?.set(tag, attempt);
      const end = (isSuccessful: boolean) => {
        attempt.isSuccessful = isSuccessful;
        done(isSuccessful);
        for (const answer of attempt.waiting) {
          answer(isSuccessful);
        }
      };
      const links = [...chain, tag];
      const setUp = (index: number) => {
        // A tag before this one can withdraw consent, or wait while the visitor does.
        if (signal.aborted || !hasConsent(tag, read)) {
          // The tag has not run, so a later event may still fire it.
          attempts?.delete(tag);
          end(false);
          return;
        }
        const step = setupTag[index];
        if (!step) {
          perform(tag, (isSuccessful) => {
            end(isSuccessful);
            // Tags that follow wait until the other tags of this event have started.
            setTimeout(() => {
              for (const name of followersOf(tag, isSuccessful)) {
                pending += 1;
                start(byName.get(name), links, release);
              }
              release();
            }, 0);
          });
          return;
        }
        start(byName.get(step.tagName ?? ""), links, (isSuccessful) => {
          if (!isSuccessful && step.stopOnSetupFailure) {
            end(false);
          } else {
            setUp(index + 1);
          }
        });
      };
      setUp(0);
    };
    /** A paused tag has no report, but the tags after it may run. */
    const answer = (tag: ExportedTag) => (isSuccessful: boolean) => {
      if (!isSuccessful && tag.paused) {
        for (const name of followersOf(tag, false)) {
          pending += 1;
          start(byName.get(name), [tag], release);
        }
      }
    };
    const chosen = tags
      .filter(
        ({ blockingTriggerId = [], firingTriggerId = [] }) =>
          firingTriggerId.some((id) => fired.has(id)) &&
          !blockingTriggerId.some((id) => fired.has(id))
      )
      .map((tag) => ({ priority: priorityOf(tag, read), tag }))
      .toSorted((left, right) => right.priority - left.priority);
    for (const { tag } of chosen) {
      start(tag, [], answer(tag));
    }
    if (event.timeout !== undefined && event.timeout > 0) {
      setTimeout(settle, event.timeout);
    }
    release();
    return reports.length > 0;
  };
  return { run };
};
