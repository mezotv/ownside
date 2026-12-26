import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

export interface PeerHost {
  iceServers: RTCIceServer[];
  video: boolean;
  onConnected: () => void;
  onEnd: () => void;
  onError: () => void;
  onLocal: (media: MediaStream) => void;
  onRemote: (media: MediaStream) => void;
  send: (kind: "candidate" | "sdp", value: Fields) => void;
}

const findDevices = async () => {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    audio: devices.some(({ kind }) => kind === "audioinput"),
    video: devices.some(({ kind }) => kind === "videoinput"),
  };
};

const toggle = (tracks: MediaStreamTrack[] = []) => {
  const enabled = tracks.length > 0 && !tracks[0]?.enabled;
  for (const track of tracks) {
    track.enabled = enabled;
  }
  return enabled;
};

/** One WebRTC connection between the visitor and an operator. */
export const createPeer = (host: PeerHost) => {
  const scope = createScope();
  const connection = new RTCPeerConnection({ iceServers: host.iceServers });
  let local: MediaStream | undefined;
  let retried = false;
  let camera: MediaStreamTrack | undefined;
  let screen: RTCRtpSender | undefined;
  let screenTrack: MediaStreamTrack | undefined;
  let cancelGrace: (() => void) | undefined;

  /** A step that fails because the call ended is not an error to show. */
  const reportError = () => {
    if (scope.active) {
      host.onError();
    }
  };
  const describe = async (kind: "answer" | "offer") => {
    try {
      const description =
        kind === "answer"
          ? await connection.createAnswer()
          : await connection.createOffer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: true,
            });
      if (!scope.active) {
        return;
      }
      await connection.setLocalDescription(description);
      host.send("sdp", { sdp: description.sdp, type: description.type });
    } catch {
      reportError();
    }
  };
  const openMedia = async (retry: boolean) => {
    try {
      const devices = await findDevices();
      if (!scope.active) {
        return;
      }
      if (!devices.audio) {
        host.onError();
        return;
      }
      const media = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: host.video && devices.video,
      });
      if (!scope.active) {
        for (const track of media.getTracks()) {
          track.stop();
        }
        return;
      }
      if (retry) {
        retried = true;
        for (const sender of connection.getSenders()) {
          sender.track?.stop();
          connection.removeTrack(sender);
        }
      }
      local = media;
      host.onLocal(media);
      for (const track of media.getTracks()) {
        connection.addTrack(track, media);
      }
      if (!retry) {
        await describe("answer");
      }
    } catch {
      reportError();
    }
  };

  const controller = new AbortController();
  const { signal } = controller;
  connection.addEventListener(
    "icecandidate",
    ({ candidate }) => {
      if (candidate) {
        host.send("candidate", {
          candidate: candidate.candidate,
          sdpMLineIndex: candidate.sdpMLineIndex,
          sdpMid: candidate.sdpMid,
        });
      }
    },
    { signal }
  );
  connection.addEventListener(
    "track",
    ({ streams }) => {
      const [remote] = streams;
      if (remote) {
        host.onRemote(remote);
      }
    },
    { signal }
  );
  connection.addEventListener("negotiationneeded", () => describe("offer"), {
    signal,
  });
  connection.addEventListener(
    "iceconnectionstatechange",
    () => {
      const { iceConnectionState } = connection;
      cancelGrace?.();
      cancelGrace = undefined;
      if (iceConnectionState === "failed" || iceConnectionState === "closed") {
        host.onEnd();
      } else if (iceConnectionState === "disconnected") {
        cancelGrace = scope.timeout(host.onEnd, 5000);
      } else if (iceConnectionState === "connected") {
        host.onConnected();
        if (!retried) {
          scope.timeout(() => openMedia(true), 200);
        }
      }
    },
    { signal }
  );

  const endScreen = async () => {
    screenTrack?.stop();
    screenTrack = undefined;
    if (screen && camera) {
      await screen.replaceTrack(camera);
    } else if (screen) {
      connection.removeTrack(screen);
    }
    camera = undefined;
    screen = undefined;
  };

  return {
    async addCandidate(value: Fields) {
      const candidate = textOf(value.candidate);
      if (candidate === undefined) {
        return;
      }
      try {
        await connection.addIceCandidate({
          candidate,
          sdpMLineIndex: numberOf(value.sdpMLineIndex) ?? null,
        });
      } catch {
        // A candidate for a line that was removed is not needed.
      }
    },
    close() {
      scope.dispose();
      controller.abort();
      screenTrack?.stop();
      camera?.stop();
      for (const sender of connection.getSenders()) {
        sender.track?.stop();
      }
      connection.close();
    },
    async receive(value: Fields) {
      const { sdp, type } = fieldsOf(value);
      const text = textOf(sdp);
      if (!text || (type !== "offer" && type !== "answer")) {
        return;
      }
      try {
        await connection.setRemoteDescription({ sdp: text, type });
        if (!scope.active) {
          return;
        }
        if (!local) {
          await openMedia(false);
        } else if (type === "offer") {
          await describe("answer");
        }
      } catch {
        reportError();
      }
    },
    toggleCamera: () => toggle(local?.getVideoTracks()),
    toggleMicrophone: () => toggle(local?.getAudioTracks()),
    async toggleScreen() {
      if (screenTrack) {
        await endScreen();
        return false;
      }
      let track: MediaStreamTrack | undefined;
      try {
        const media = await navigator.mediaDevices.getDisplayMedia({
          video: true,
        });
        [track] = media.getVideoTracks();
        if (!track || !scope.active) {
          track?.stop();
          return false;
        }
        screen = connection
          .getSenders()
          .find((sender) => sender.track?.kind === "video");
        if (screen) {
          camera = screen.track ?? undefined;
          await screen.replaceTrack(track);
        } else if (local) {
          screen = connection.addTrack(track, local);
        }
        screenTrack = track;
        track.addEventListener("ended", endScreen, { once: true, signal });
        return true;
      } catch {
        track?.stop();
        return false;
      }
    },
  };
};

export type Peer = ReturnType<typeof createPeer>;
