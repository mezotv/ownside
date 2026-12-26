import { readStorage, writeStorage } from "@ownside/core/storage";
import { numberOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createAssist } from "./assist.js";
import { createMirror } from "./mirror.js";
import type { RecordedEvent } from "./mirror.js";
import { readStamp, writeStamp } from "./stamps.js";
import type { Stream } from "./stream.js";
import { sessionOf } from "./wire.js";
import type { Wire } from "./wire.js";

export type { RecordedEvent } from "./mirror.js";

/**
 * Records the page as rrweb events. The recorder decides what it leaves out, so
 * mask form values and private text there.
 */
export interface PageRecorder {
  record: (emit: (event: RecordedEvent) => void) => () => void;
}

export interface BrowsingHost {
  ignoresPrivacy: () => boolean;
  ask: (answer: (accepted: boolean) => void) => void;
  onActive: (active: boolean, stop: () => void) => void;
}

const events = [
  "browsing:action:start",
  "browsing:action:stop",
  "browsing:action:heartbeat",
  "browsing:assist:start",
  "browsing:assist:stop",
  "browsing:assist:heartbeat",
  "browsing:assist:mouse",
  "browsing:assist:scroll",
  "browsing:assist:click",
];
const loadRecorder = async () => {
  const { pageRecorder } = await import("./page-recorder.js");
  return pageRecorder;
};
const silence = 45_000;
const fullSnapshot = 2;

/** Let an operator watch this page after the visitor agrees. */
export const createBrowsing = (
  wire: Wire,
  stream: Stream,
  host: BrowsingHost
) => {
  const { recorder, websiteId } = wire.options;
  const { scope } = wire;
  const key = `crisp-client/browsing/${websiteId}`;
  const consentPath = ["browsing-consent", websiteId];
  const assist = createAssist(scope);
  let session: string | undefined;
  let browsingId: string | undefined;
  let heard = 0;
  let playing = false;
  let assisting = false;
  let stopRecorder: (() => void) | undefined;
  let release: (() => void)[] = [];
  let endAssist: (() => void) | undefined;
  let lastTab = 0;
  let attempt = 0;
  const endRecording = () => {
    attempt += 1;
    stopRecorder?.();
    stopRecorder = undefined;
  };
  scope.add(endRecording);

  const store = () =>
    writeStorage(
      "sessionStorage",
      key,
      JSON.stringify({
        browsing_id: browsingId ?? null,
        is_playing: playing,
        last_heartbeat: heard || null,
        session_id: session ?? null,
      })
    );
  const sendTab = () =>
    stream.emit("browsing:stream:tab", {
      height: window.innerHeight,
      title: document.title,
      url: document.location.href,
      width: window.innerWidth,
    });

  const setAssist = (next: boolean) => {
    endAssist?.();
    endAssist = undefined;
    if (next) {
      endAssist = scope.timeout(() => setAssist(false), silence);
    }
    if (next === assisting) {
      return;
    }
    assisting = next;
    stream.emit(`browsing:assist:${next ? "started" : "stopped"}`);
    if (next) {
      assist.start();
    } else {
      assist.remove();
    }
  };

  const cancelTimers = () => {
    for (const cancel of release) {
      cancel();
    }
    release = [];
  };
  const stop = () => {
    if (!session) {
      return;
    }
    const wasPlaying = playing;
    setAssist(false);
    endRecording();
    cancelTimers();
    session = undefined;
    browsingId = undefined;
    heard = 0;
    playing = false;
    store();
    if (wasPlaying) {
      stream.emit("browsing:action:stopped");
      host.onActive(false, stop);
    }
    stream.release();
  };
  const keepAlive = () => {
    release.push(
      scope.interval(() => {
        stream.emit("browsing:heartbeat");
        if (Date.now() - heard >= silence) {
          stop();
        }
      }, 10_000)
    );
  };

  const play = async (resumed: boolean) => {
    endRecording();
    const own = attempt;
    playing = true;
    heard = Date.now();
    store();
    sendTab();
    let source: PageRecorder;
    try {
      source = recorder || (await loadRecorder());
    } catch {
      // The page could not load the recorder, so there is nothing to show.
      if (own === attempt) {
        stop();
      }
      return;
    }
    if (own !== attempt) {
      return;
    }
    const mirror = createMirror((part) => {
      if (playing) {
        stream.emit("browsing:stream:mirror", part);
      }
    });
    let started = false;
    let batch: RecordedEvent[] = [];
    const flush = () => {
      if (started && batch.length) {
        mirror("applyChanged", batch);
        batch = [];
      }
    };
    stopRecorder = source.record((event) => {
      batch.push(event);
      if (!started && event.type === fullSnapshot) {
        started = true;
        mirror("initialize", batch);
        batch = [];
      } else if (batch.length >= 50) {
        flush();
      }
    });
    release.push(scope.interval(flush, 1000));
    if (!resumed) {
      stream.emit("browsing:action:started");
    }
    host.onActive(true, stop);
  };

  const answer = (accepted: boolean) => {
    if (!session) {
      return;
    }
    if (!accepted) {
      stream.emit("browsing:request:decline");
      stop();
      return;
    }
    heard = Date.now();
    keepAlive();
    stream.emit("browsing:request:accept", { useragent: navigator.userAgent });
    writeStamp("true", ...consentPath);
  };
  const begin = (target: string, resume: boolean) => {
    session = target;
    stream.bind({
      events,
      onBound() {
        const declined = !host.ignoresPrivacy() && navigator.doNotTrack === "1";
        if (recorder === false || declined) {
          stream.emit("browsing:request:decline");
          stop();
        } else if (resume) {
          stream.emit("browsing:resume", { browsing_id: browsingId });
          keepAlive();
          if (playing) {
            play(true);
          }
        } else if (
          host.ignoresPrivacy() ||
          readStamp(...consentPath) === "true"
        ) {
          answer(true);
        } else {
          host.ask(answer);
        }
      },
      onLost: stop,
      session: target,
    });
  };

  wire.socket.on("browsing:request:initiate", (data) => {
    if (!session) {
      begin(sessionOf(wire, data), false);
    }
  });
  const whenActive = (run: (data: Fields) => void) => (data: Fields) => {
    if (session && browsingId) {
      run(data);
    }
  };
  const whenAssisting = (run: (data: Fields) => void) =>
    whenActive((data) => {
      if (assisting) {
        run(data);
      }
    });
  const { on } = stream;
  on("browsing:request:initiated", (data) => {
    if (session) {
      browsingId = textOf(data.browsing_id);
      heard = Date.now();
      store();
    }
  });
  on(
    "browsing:action:start",
    whenActive(() => play(false))
  );
  on("browsing:action:stop", whenActive(stop));
  on(
    "browsing:action:heartbeat",
    whenActive(() => {
      heard = Date.now();
      store();
    })
  );
  on(
    "browsing:assist:start",
    whenActive(() => setAssist(true))
  );
  on(
    "browsing:assist:stop",
    whenActive(() => setAssist(false))
  );
  on(
    "browsing:assist:heartbeat",
    whenAssisting(() => setAssist(true))
  );
  on("browsing:assist:mouse", whenAssisting(assist.mouse));
  on("browsing:assist:scroll", whenAssisting(assist.scroll));
  on("browsing:assist:click", whenAssisting(assist.click));

  let cancelResize: (() => void) | undefined;
  scope.listen(window, "resize", () => {
    cancelResize?.();
    cancelResize = scope.timeout(() => {
      const now = Date.now();
      if (playing && now - lastTab > 1000) {
        sendTab();
      }
      lastTab = now;
    }, 1000);
  });

  return {
    /** Continue on the next page when the operator is still watching. */
    resume() {
      const stored = parseFields(readStorage("sessionStorage", key));
      const target = textOf(stored?.session_id);
      const id = textOf(stored?.browsing_id);
      const last = numberOf(stored?.last_heartbeat) ?? 0;
      if (stored && target && id && Date.now() - last < silence) {
        browsingId = id;
        heard = last;
        playing = stored.is_playing === true;
        begin(target, true);
      }
    },
    stop,
    /** A page that unloads keeps its state so the next page can resume. */
    suspend() {
      endRecording();
      cancelTimers();
      session = undefined;
      stream.release();
    },
  };
};

export type Browsing = ReturnType<typeof createBrowsing>;
