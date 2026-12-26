import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createPeer } from "./peer.js";
import type { Peer } from "./peer.js";
import type { Stream } from "./stream.js";
import { sessionOf } from "./wire.js";
import type { Wire } from "./wire.js";

export type CallStage = "active" | "connecting" | "error" | "ended" | "ringing";
export interface CallHost {
  onLocal: (media: MediaStream) => void;
  onRemote: (media: MediaStream) => void;
  onStage: (stage: CallStage, name: string) => void;
}

const events = [
  "call:request:initiate",
  "call:request:accepted",
  "call:request:declined",
  "call:action:stopped",
  "call:signaling:sdp",
  "call:signaling:candidate",
];

const publicServers = [
  {
    urls: [
      "stun:stun.media.crisp.chat:3478",
      "stun:stun.media.crisp.chat:3479",
    ],
  },
];

export const canCall = () =>
  "RTCPeerConnection" in globalThis && Boolean(navigator.mediaDevices);

/** Audio and video calls that an operator starts. */
export const createCall = (wire: Wire, stream: Stream, host: CallHost) => {
  let active = false;
  let accepted = false;
  let caller = "";
  let user: Fields = {};
  let video = false;
  let peer: Peer | undefined;
  let stopHeartbeat: (() => void) | undefined;

  const end = () => {
    if (!active) {
      return;
    }
    active = false;
    accepted = false;
    peer?.close();
    peer = undefined;
    stopHeartbeat?.();
    stopHeartbeat = undefined;
    stream.release();
    host.onStage("ended", caller);
  };
  const openPeer = () => {
    peer ??= createPeer({
      iceServers: wire.options.iceServers ?? publicServers,
      onConnected: () => host.onStage("active", caller),
      onEnd: end,
      onError: () => host.onStage("error", caller),
      onLocal: host.onLocal,
      onRemote: host.onRemote,
      send: (kind, value) =>
        stream.emit(`call:signaling:${kind}`, { from: "user", [kind]: value }),
      video,
    });
    return peer;
  };
  wire.socket.on("call:request:initiate", (data) => {
    if (active) {
      return;
    }
    active = true;
    user = fieldsOf(data.user);
    caller = textOf(user.nickname) ?? "";
    video = data.mode === "video";
    stream.bind({
      events,
      onBound() {
        if (!canCall()) {
          stream.emit("call:request:decline");
          end();
          return;
        }
        stream.emit("call:request:initiated", { call_id: data.call_id });
        stopHeartbeat = wire.scope.interval(
          () => stream.emit("call:heartbeat"),
          10_000
        );
        host.onStage("ringing", caller);
      },
      onLost: end,
      session: sessionOf(wire, data),
    });
  });
  // Another tab of the same visitor may answer first.
  stream.on("call:request:accepted", () => {
    if (!accepted) {
      end();
    }
  });
  stream.on("call:request:declined", end);
  stream.on("call:action:stopped", end);
  const signal = (handle: (data: Fields) => void) => (data: Fields) => {
    if (active && accepted && data.from === "operator") {
      handle(data);
    }
  };
  stream.on(
    "call:signaling:sdp",
    signal((data) => openPeer().receive(fieldsOf(data.sdp)))
  );
  stream.on(
    "call:signaling:candidate",
    signal((data) => openPeer().addCandidate(fieldsOf(data.candidate)))
  );
  wire.scope.add(end);

  return {
    accept() {
      if (active) {
        accepted = true;
        stream.emit("call:request:accept");
        host.onStage("connecting", caller);
      }
    },
    decline() {
      if (active) {
        stream.emit("call:request:decline");
        end();
      }
    },
    stop() {
      if (active) {
        stream.emit("call:action:stopped");
        end();
      }
    },
    toggleCamera: () => peer?.toggleCamera() ?? false,
    toggleMicrophone: () => peer?.toggleMicrophone() ?? false,
    toggleScreen: async () => (await peer?.toggleScreen()) ?? false,
    get user() {
      return user;
    },
    get video() {
      return video;
    },
  };
};

export type Call = ReturnType<typeof createCall>;
