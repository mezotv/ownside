import { every } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { md5Hex } from "@ownside/core/digests";
import { parseFields, textOf } from "@ownside/core/values";
import { wrapMethod } from "@ownside/replay/patch";

import type { UserAttributes } from "./attributes.js";
import { watchAutotags } from "./autotags.js";
import type { TagPlace } from "./autotags.js";
import type { Clock, Tag } from "./events.js";
import { isAccepted, uploadContent } from "./http.js";
import {
  visibleBottom,
  watchInteractions,
  windowSize,
} from "./interactions.js";
import type { Interactions } from "./interactions.js";
import { startMirror } from "./mirror.js";
import type { Mirror } from "./mirror.js";
import type { Privacy } from "./privacy.js";
import { describeHiddenRules } from "./rules.js";
import type { Sessions } from "./session.js";
import type { Site } from "./settings.js";
import type { Signals } from "./signals.js";
import { megabytes } from "./stream.js";
import type { Stream } from "./stream.js";
import { createTargeting } from "./targeting.js";
import { encodeText } from "./text.js";

const playbackVersion = 3;
const longestTag = 250;
const tooLarge = 413;
const hashInterval = 30_000;
/** The build of the original that this package follows. Hotjar expects a known one. */
const revision = "bb6de38";

const hashUrl = (url: string) => md5Hex(encodeText(url));

export interface RecorderOptions {
  attributes: UserAttributes;
  contentHost: string;
  now: Clock;
  privacy: Privacy;
  sessions: Sessions;
  signals: Signals;
  site: Site;
  stream: Stream;
  visitorId: string;
}
type TagKind = "autotag_recording" | "tag_recording";

/** Record page views for as long as the site settings and the session allow it. */
export const createRecorder = (
  signal: AbortSignal,
  {
    attributes,
    contentHost,
    now,
    privacy,
    sessions,
    signals,
    site,
    stream,
    visitorId,
  }: RecorderOptions
) => {
  const scriptId = randomId();
  const targeting = createTargeting(signals, attributes.get);
  signal.addEventListener("abort", targeting.stop, { once: true });
  const closedRoots = new WeakMap<Element, ShadowRoot>();
  const waitingTags: Record<TagKind, Tag[]> = {
    autotag_recording: [],
    tag_recording: [],
  };
  let page = { hash: "", key: "", url: "" };
  let content: { hash: string; id: string } | undefined;
  let submitted = false;
  let waitingPages: string[] = [];
  /** Whether the visitor's actions are recorded at all. */
  let recording = false;
  /** Whether the current page has started its recording. */
  let active = false;
  let resumed = false;
  let autotagging = false;
  let interactions: Interactions | undefined;
  let mirror: Mirror | undefined;
  let mirrorLifetime = new AbortController();

  const addTags = (
    kind: TagKind,
    names: readonly string[],
    place?: TagPlace
  ) => {
    const tags = names
      .map((name) => name.trim())
      .filter((name) => name.length > 0 && name.length <= longestTag)
      .map((name): Tag => ({ name, ...now(), ...place }));
    if (tags.length === 0) {
      return;
    }
    if (active) {
      stream.set(kind, tags);
      stream.flush();
    } else {
      waitingTags[kind].push(...tags);
    }
  };
  const sendWaitingTags = (kind: TagKind) => {
    const tags = waitingTags[kind];
    if (tags.length > 0) {
      waitingTags[kind] = [];
      stream.set(kind, tags);
      stream.flush();
    }
  };
  const sendAttributes = () => {
    const unsent = site.userAttributes ? attributes.unsent() : undefined;
    if (unsent && recording) {
      stream.set("identify_user", {
        attributes: unsent,
        hj_id: visitorId,
        user_id: attributes.id,
        ...now(),
      });
      stream.flush();
    }
    return unsent;
  };

  const greet = () => {
    const { height, width } = windowSize();
    const { time, timestamp } = now();
    // A new visitor is marked after the recording starts, so read that late.
    stream.set("recording_helo", () => ({
      first_seen: sessions.current?.firstSeen === true,
      page_visit_info: {
        accept_language: navigator.language,
        page_url: page.url,
        script_revision: revision,
        site_id: site.siteId,
        url_hash: page.hash,
        user_agent: navigator.userAgent,
        window_height: height,
        window_width: width,
        ...(document.referrer && { referrer: document.referrer }),
      },
      playback_version: playbackVersion,
      resumed,
      script_context_id: scriptId,
      start_time: time,
      start_timestamp: timestamp,
    }));
    stream.flush();
  };

  /** Tell which snapshot each waiting page view started from. */
  const reportContent = () => {
    if (!content) {
      return;
    }
    const pages = waitingPages;
    waitingPages = [];
    for (const key of pages) {
      const addresses = Array.from(document.styleSheets, ({ href }) => href);
      stream.isolate(
        "report_content",
        {
          content_submitted: submitted,
          page_content_url_md5: content.hash,
          page_content_uuid: content.id,
          web_resource_infos: addresses
            .filter((url) => url?.startsWith("http"))
            .map((url) => ({
              content_type: 2,
              url: url ?? "",
              url_hash: hashUrl(url ?? ""),
            })),
        },
        key
      );
    }
    submitted = false;
  };
  const upload = async (text: string, hash: string, lifetime: AbortSignal) => {
    const reply = await uploadContent(
      lifetime,
      contentHost,
      site.features.has("ingestion.http") ? undefined : site.siteId,
      text
    );
    if (lifetime.aborted) {
      return;
    }
    const id = textOf(parseFields(reply.text)?.content_uuid);
    if (isAccepted(reply.status) && id) {
      content = { hash, id };
      submitted = true;
      reportContent();
    } else if (reply.status === tooLarge) {
      stream.append("content_size_too_large", {
        size: megabytes(text.length),
        source: "page_visit",
        timestamp: Date.now(),
      });
    }
  };

  const reportHiddenRules = () => {
    const rules = describeHiddenRules();
    if (rules.length > 0) {
      stream.append("inserted_rule", { rules, ...now() });
    }
  };
  /** Copy the page once. Later page views continue with the same copy. */
  const copyPage = () => {
    mirrorLifetime = new AbortController();
    const lifetime = AbortSignal.any([signal, mirrorLifetime.signal]);
    mirror = startMirror(lifetime, {
      closedRoots,
      now,
      onRoot: (root) => interactions?.observeRoot(root),
      privacy,
      stream,
    });
    const text = JSON.stringify(mirror.page);
    const { hash } = page;
    stream.whenAccepted(() => {
      if (!lifetime.aborted) {
        void stream.track(upload(text, hash, lifetime));
      }
    });
    reportHiddenRules();
  };

  const begin = () => {
    if (!sessions.current?.recording) {
      sessions.update({ recording: true });
    }
    recording = true;
    active = true;
    greet();
    waitingPages.push(page.key);
    reportContent();
    stream.set("scroll_reach", { max_bottom: visibleBottom() });
    interactions ??= watchInteractions(
      signal,
      now,
      privacy,
      stream,
      () => recording
    );
    if (!mirror) {
      copyPage();
    }
    if (!autotagging && site.features.has("settings.billing_v2")) {
      autotagging = true;
      watchAutotags(signal, signals, (names, place) =>
        addTags("autotag_recording", names, place)
      );
    }
    sendWaitingTags("tag_recording");
    sendWaitingTags("autotag_recording");
    sendAttributes();
  };

  const stopAttach = wrapMethod(
    Element.prototype,
    "attachShadow",
    (original) =>
      function attachShadow(this: Element, init) {
        const root = original.call(this, init);
        closedRoots.set(this, root);
        mirror?.observeRoot(root);
        return root;
      }
  );
  signal.addEventListener("abort", stopAttach, { once: true });
  every(signal, hashInterval, attributes.refresh);

  return {
    /** Forget the page, because the next session starts from nothing. */
    reset() {
      mirrorLifetime.abort();
      mirror = undefined;
      content = undefined;
      submitted = false;
      waitingPages = [];
      waitingTags.autotag_recording = [];
      waitingTags.tag_recording = [];
      active = false;
    },
    sendAttributes() {
      if (recording) {
        sendAttributes();
      }
    },
    /** Record the current page if a targeting rule allows it, now or after a trigger. */
    start(url: string) {
      resumed ||= sessions.current?.resumed === true;
      active = false;
      if (!site.record) {
        return;
      }
      recording = sessions.current?.recording === true;
      const { key } = page;
      const beginOnce = () => {
        if (!active || page.key !== key) {
          begin();
        }
      };
      if (site.recordRules.length === 0 || recording) {
        beginOnce();
      } else {
        targeting.match({ rules: site.recordRules }, url, beginOnce);
      }
      if (sessions.current?.resumed) {
        sessions.update({ resumed: false });
        interactions?.resume();
      }
    },
    tag: (names: readonly string[]) => addTags("tag_recording", names),
    /** Record new attributes, and return them for requests that also carry them. */
    takeAttributes: sendAttributes,
    /** Name a page view. Events from now on belong to it. */
    trackPage(url: string) {
      page = { hash: hashUrl(url), key: randomId(), url };
      stream.setPage(page.key);
    },
  };
};
export type Recorder = ReturnType<typeof createRecorder>;
